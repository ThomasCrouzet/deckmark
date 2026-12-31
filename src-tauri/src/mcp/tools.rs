//! The file tools of the MCP server.
//!
//! The behavior mirrors the deprecated Node server in `bin/deckmark-mcp.mjs`
//! and the contract of `cli/mcp.test.ts`: same limits, same error codes, same
//! result shapes. Every read repeats the authorization on the opened object.

use crate::mcp::paths::{
    approved_real_path, classify, is_sensitive_path, is_text_path, normalize_project_path,
    open_authorized, project_location, read_text_authorized, safe_path, FileKind, PathError,
    MAX_DEPTH, MAX_DIRECTORIES, MAX_FILES, MAX_INLINE_PATCH_BYTES, MAX_ISSUES,
    MAX_PATCH_INPUT_CHARS, MAX_TOTAL_TEXT_BYTES, MAX_VISITED,
};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub struct Deadline {
    limit: Instant,
}

impl Deadline {
    pub fn new() -> Self {
        Self {
            limit: Instant::now() + Duration::from_millis(crate::mcp::paths::REQUEST_DEADLINE_MS),
        }
    }

    pub fn check(&self) -> Result<(), PathError> {
        if Instant::now() > self.limit {
            return Err(PathError::new(
                "deadline",
                "Operation exceeded the 10 s deadline",
            ));
        }
        Ok(())
    }
}

/// The result of one tool call: the text content and the error flag.
pub struct ToolOutput {
    pub text: String,
    pub is_error: bool,
}

impl ToolOutput {
    pub fn value(value: Value) -> Self {
        Self {
            text: serde_json::to_string_pretty(&value).unwrap_or_default(),
            is_error: false,
        }
    }

    pub fn error(error: &PathError) -> Self {
        Self {
            text: format!("{}: {}", error.code, error.message),
            is_error: true,
        }
    }
}

fn kind_str(kind: FileKind) -> &'static str {
    kind.as_str()
}

struct WalkEntry {
    path: String,
    kind: FileKind,
    bytes: u64,
}

struct WalkResult {
    files: Vec<WalkEntry>,
    truncated: bool,
}

/// The size of one authorized file.
fn authorized_size(roots: &[PathBuf], absolute: &Path) -> Result<u64, PathError> {
    let opened = open_authorized(roots, absolute)?;
    Ok(opened.size)
}

/// Iterative directory walk with explicit budgets. Directory count, depth,
/// visited entries, files and elapsed time all have limits. The directory is
/// re-resolved before it is opened, and file reads repeat the decision on
/// their own descriptor.
fn walk(roots: &[PathBuf], root: &Path, deadline: &Deadline) -> Result<WalkResult, PathError> {
    let mut output: Vec<WalkEntry> = Vec::new();
    let mut directories = 0_usize;
    let mut visited = 0_usize;
    let mut truncated = false;
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((directory, depth)) = stack.pop() {
        if output.len() >= MAX_FILES {
            break;
        }
        deadline.check()?;
        if depth > MAX_DEPTH {
            truncated = true;
            continue;
        }
        directories += 1;
        if directories > MAX_DIRECTORIES {
            truncated = true;
            break;
        }
        // Re-resolve the directory before it is opened. File reads repeat this
        // decision on their own descriptor.
        let listing_directory = match fs::canonicalize(&directory) {
            Ok(real) => match approved_real_path(roots, &real) {
                Ok(_) => real,
                Err(_) => {
                    truncated = true;
                    continue;
                }
            },
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        let read_dir = match fs::read_dir(&listing_directory) {
            Ok(read_dir) => read_dir,
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        for entry in read_dir {
            visited += 1;
            if visited > MAX_VISITED || output.len() >= MAX_FILES {
                truncated = true;
                break;
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(_) => {
                    truncated = true;
                    continue;
                }
            };
            let name = entry.file_name();
            let name_text = name.to_string_lossy();
            if name_text == "node_modules" || name_text == ".git" || name_text == ".mdsh" {
                continue;
            }
            let absolute = listing_directory.join(&name);
            let relative_path = absolute
                .strip_prefix(root)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            if is_sensitive_path(&relative_path) {
                continue;
            }
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => {
                    truncated = true;
                    continue;
                }
            };
            if file_type.is_dir() {
                stack.push((absolute, depth + 1));
            } else if file_type.is_file() {
                match authorized_size(roots, &absolute) {
                    Ok(bytes) => output.push(WalkEntry {
                        path: relative_path,
                        kind: classify(&absolute),
                        bytes,
                    }),
                    Err(_) => truncated = true,
                }
            }
        }
    }
    Ok(WalkResult {
        files: output,
        truncated,
    })
}

fn list_files(roots: &[PathBuf], deadline: &Deadline) -> Result<Value, PathError> {
    let mut files: Vec<WalkEntry> = Vec::new();
    let mut truncated = false;
    for root in roots {
        let result = walk(roots, root, deadline)?;
        truncated |= result.truncated;
        files.extend(result.files);
        if files.len() >= MAX_FILES {
            truncated = true;
            break;
        }
    }
    let over = files.len() > MAX_FILES;
    files.truncate(MAX_FILES);
    let listing: Vec<Value> = files
        .iter()
        .map(|entry| {
            json!({
                "path": entry.path,
                "kind": kind_str(entry.kind),
                "bytes": entry.bytes,
            })
        })
        .collect();
    Ok(json!({
        "files": listing,
        "truncated": truncated || over,
    }))
}

struct CollectedFile {
    absolute: PathBuf,
}

struct Collected {
    files: Vec<CollectedFile>,
    truncated: bool,
}

fn collect_files(
    roots: &[PathBuf],
    base: &[PathBuf],
    deadline: &Deadline,
) -> Result<Collected, PathError> {
    let mut files: Vec<CollectedFile> = Vec::new();
    let mut truncated = false;
    for entry in base {
        let metadata = match fs::metadata(entry) {
            Ok(metadata) => metadata,
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        if metadata.is_file() {
            files.push(CollectedFile {
                absolute: entry.clone(),
            });
            continue;
        }
        let result = walk(roots, entry, deadline)?;
        truncated |= result.truncated;
        for file in result.files {
            files.push(CollectedFile {
                absolute: entry.join(&file.path),
            });
        }
        if files.len() >= MAX_FILES {
            truncated = true;
            break;
        }
    }
    let over = files.len() > MAX_FILES;
    files.truncate(MAX_FILES);
    Ok(Collected {
        files,
        truncated: truncated || over,
    })
}

fn read_text(roots: &[PathBuf], absolute: &Path) -> Result<String, PathError> {
    read_text_authorized(roots, absolute)
}

fn tool_read_file(roots: &[PathBuf], args: &Map<String, Value>) -> Result<Value, PathError> {
    let requested = args.get("path").and_then(Value::as_str).unwrap_or_default();
    let absolute = safe_path(roots, requested)?;
    let kind = classify(&absolute);
    if kind == FileKind::Image || kind == FileKind::Pdf {
        return Ok(json!({
            "path": requested,
            "kind": kind_str(kind),
            "bytes": authorized_size(roots, &absolute)?,
            "text": Value::Null,
        }));
    }
    Ok(json!({
        "path": requested,
        "kind": kind_str(kind),
        "text": read_text(roots, &absolute)?,
    }))
}

/// Splits like the Node `text.split(/\r?\n/)`: a `\r` before a `\n` belongs to
/// the separator, a lone `\r` stays in the line.
fn split_lines(text: &str) -> Vec<String> {
    text.replace("\r\n", "\n")
        .split('\n')
        .map(str::to_owned)
        .collect()
}

fn tool_search(
    roots: &[PathBuf],
    args: &Map<String, Value>,
    deadline: &Deadline,
) -> Result<Value, PathError> {
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if query.is_empty() {
        return Err(PathError::new("input", "Query is required"));
    }
    // Node reads `Number(args.limit ?? 50)`: a missing or null limit is 50.
    let match_limit = args
        .get("limit")
        .map(|value| match value {
            Value::Null => 50.0,
            Value::Bool(flag) => {
                if *flag {
                    1.0
                } else {
                    0.0
                }
            }
            Value::Number(number) => number.as_f64().unwrap_or(f64::NAN),
            Value::String(text) => text.parse::<f64>().unwrap_or(f64::NAN),
            _ => f64::NAN,
        })
        .unwrap_or(50.0)
        .clamp(1.0, 100.0);
    let base: Vec<PathBuf> = match args.get("path").and_then(Value::as_str) {
        Some(path) if !path.is_empty() => vec![safe_path(roots, path)?],
        _ => roots.to_vec(),
    };
    let collected = collect_files(roots, &base, deadline)?;
    let mut hits: Vec<Value> = Vec::new();
    let mut total_bytes = 0_usize;
    let mut truncated = collected.truncated;
    'files: for file in &collected.files {
        deadline.check()?;
        if !is_text_path(&file.absolute) {
            continue;
        }
        let text = read_text(roots, &file.absolute)?;
        total_bytes += utf16_len(&text);
        if total_bytes > MAX_TOTAL_TEXT_BYTES {
            truncated = true;
            break;
        }
        for (index, line) in split_lines(&text).iter().enumerate() {
            if !line.contains(query) {
                continue;
            }
            let root_of_file = roots
                .iter()
                .find(|root| {
                    let root_text = root.to_string_lossy();
                    let file_text = file.absolute.to_string_lossy();
                    file_text.starts_with(&format!("{root_text}{}", std::path::MAIN_SEPARATOR))
                })
                .unwrap_or(&roots[0]);
            let relative = file
                .absolute
                .strip_prefix(root_of_file)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            hits.push(json!({
                "path": relative,
                "line": index + 1,
                "text": line.chars().take(200).collect::<String>(),
            }));
            if hits.len() as f64 >= match_limit {
                break 'files;
            }
        }
    }
    Ok(json!({
        "query": query,
        "hits": hits,
        "truncated": truncated || hits.len() as f64 >= match_limit,
    }))
}

fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    let bytes = text.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'\n' {
            starts.push(index + 1);
        }
    }
    starts
}

fn line_at(starts: &[usize], offset: usize) -> usize {
    let mut low = 0_isize;
    let mut high = starts.len() as isize - 1;
    while low <= high {
        let middle = (low + high) >> 1;
        if starts[middle as usize] <= offset {
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    (high + 1) as usize
}

/// Percent-decodes like `decodeURIComponent`. Returns the original text when
/// the escape is malformed. Works on bytes so a multi-byte character next to a
/// `%` cannot panic a string slice.
fn decode_uri_component(value: &str) -> String {
    fn hex_value(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }
    let bytes = value.as_bytes();
    let mut decoded: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return value.to_string();
            }
            match (hex_value(bytes[index + 1]), hex_value(bytes[index + 2])) {
                (Some(high), Some(low)) => {
                    decoded.push(high * 16 + low);
                    index += 3;
                    continue;
                }
                _ => return value.to_string(),
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(decoded).unwrap_or_else(|_| value.to_string())
}

fn stem_of(absolute: &Path) -> String {
    let name = absolute
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let pattern = regex::Regex::new(r"\.[^.]+$").expect("stem pattern compiles");
    pattern.replace(&name, "").to_lowercase()
}

/// Finds a wiki target as the app does: a path relative to the source note,
/// then a path from the project root, with an optional `.md` suffix, then a
/// bare name.
fn wiki_target_exists(
    roots: &[PathBuf],
    source: &Path,
    target: &str,
    paths: &std::collections::HashSet<String>,
    stems: &std::collections::HashSet<String>,
) -> bool {
    let trimmed = target.trim();
    let value = decode_uri_component(trimmed);
    if value.is_empty() {
        return true;
    }
    let has_extension = regex::Regex::new(r"(?i)\.(?:md|markdown|mdx|txt)$")
        .expect("extension pattern compiles")
        .is_match(&value);
    let names: Vec<String> = if has_extension {
        vec![value.clone()]
    } else {
        vec![value.clone(), format!("{value}.md")]
    };
    if let Some((root, location_path)) = project_location(roots, source) {
        let folder = location_path
            .rsplit_once('/')
            .map(|(folder, _)| folder.to_string())
            .unwrap_or_default();
        for name in &names {
            let candidates = if folder.is_empty() {
                vec![name.clone()]
            } else {
                vec![format!("{folder}/{name}"), name.clone()]
            };
            for candidate in candidates {
                if let Some(path) = normalize_project_path(&candidate) {
                    let key = format!("{}\0{}", root.to_string_lossy(), path.to_lowercase());
                    if paths.contains(&key) {
                        return true;
                    }
                }
            }
        }
    }
    if value.contains('/') {
        return false;
    }
    let pattern = regex::Regex::new(r"(?i)\.(?:md|markdown|mdx|txt)$").expect("pattern compiles");
    let stem = pattern.replace(&value, "").to_lowercase();
    stems.contains(&stem)
}

fn tool_check(
    roots: &[PathBuf],
    args: &Map<String, Value>,
    deadline: &Deadline,
) -> Result<Value, PathError> {
    let base: Vec<PathBuf> = match args.get("path").and_then(Value::as_str) {
        Some(path) if !path.is_empty() => vec![safe_path(roots, path)?],
        _ => roots.to_vec(),
    };
    let collected = collect_files(roots, &base, deadline)?;
    let notes: Vec<&CollectedFile> = collected
        .files
        .iter()
        .filter(|file| classify(&file.absolute) == FileKind::Note)
        .collect();
    let mut stems: std::collections::HashSet<String> = std::collections::HashSet::new();
    for file in &notes {
        stems.insert(stem_of(&file.absolute));
    }
    let mut paths: std::collections::HashSet<String> = std::collections::HashSet::new();
    for file in &notes {
        if let Some((root, location_path)) = project_location(roots, &file.absolute) {
            paths.insert(format!(
                "{}\0{}",
                root.to_string_lossy(),
                location_path.to_lowercase()
            ));
        }
    }
    let mut issues: Vec<Value> = Vec::new();
    let mut total_bytes = 0_usize;
    let mut truncated = collected.truncated;
    let front_matter = regex::Regex::new(r"(?s)\A---.*?\r?\n---(?:\r?\n|\z)")
        .expect("front matter pattern compiles");
    let wiki_link =
        regex::Regex::new(r"\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]").expect("wiki pattern compiles");
    'notes: for file in &notes {
        deadline.check()?;
        if issues.len() >= MAX_ISSUES {
            truncated = true;
            break;
        }
        let text = read_text(roots, &file.absolute)?;
        total_bytes += utf16_len(&text);
        if total_bytes > MAX_TOTAL_TEXT_BYTES {
            truncated = true;
            break;
        }
        let starts = line_starts(&text);
        let absolute_text = file.absolute.to_string_lossy().into_owned();
        if text.starts_with("---") && !front_matter.is_match(&text) {
            issues.push(json!({
                "path": absolute_text,
                "line": 1,
                "severity": "error",
                "message": "Unclosed front matter",
            }));
        }
        for capture in wiki_link.captures_iter(&text) {
            if issues.len() >= MAX_ISSUES {
                truncated = true;
                break 'notes;
            }
            let whole = capture.get(0).expect("whole match");
            let target = capture.get(1).map(|m| m.as_str()).unwrap_or_default();
            if !wiki_target_exists(roots, &file.absolute, target, &paths, &stems) {
                issues.push(json!({
                    "path": absolute_text,
                    "line": line_at(&starts, whole.start()),
                    "severity": "warning",
                    "message": format!("Missing wiki target: {}", target.trim()),
                }));
            }
        }
    }
    let count = issues.len();
    Ok(json!({
        "issues": issues,
        "count": count,
        "truncated": truncated || count >= MAX_ISSUES,
    }))
}

fn tool_project_metadata(roots: &[PathBuf], deadline: &Deadline) -> Result<Value, PathError> {
    let listing = list_files(roots, deadline)?;
    let files = listing
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut kinds = Map::new();
    let mut bytes = 0_u64;
    for file in &files {
        let kind = file.get("kind").and_then(Value::as_str).unwrap_or("binary");
        let count = kinds.get(kind).and_then(Value::as_u64).unwrap_or(0);
        kinds.insert(kind.to_string(), json!(count + 1));
        bytes += file.get("bytes").and_then(Value::as_u64).unwrap_or(0);
    }
    let roots_json: Vec<Value> = roots
        .iter()
        .map(|root| json!(root.to_string_lossy()))
        .collect();
    Ok(json!({
        "roots": roots_json,
        "files": files.len(),
        "kinds": Value::Object(kinds),
        "bytes": bytes,
        "truncated": listing.get("truncated").and_then(Value::as_bool).unwrap_or(false),
    }))
}

/// The UTF-16 length, like the JavaScript `string.length` the Node server
/// limits.
fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn tool_propose_patch(roots: &[PathBuf], args: &Map<String, Value>) -> Result<Value, PathError> {
    let requested = args.get("path").and_then(Value::as_str).unwrap_or_default();
    let absolute = safe_path(roots, requested)?;
    let text = read_text(roots, &absolute)?;
    let before = args
        .get("before")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if before.is_empty() {
        return Err(PathError::new("input", "before is required"));
    }
    let after = match args.get("after") {
        Some(Value::String(value)) => value.clone(),
        Some(other) => other.to_string(),
        None => "undefined".to_string(),
    };
    if utf16_len(before) > MAX_PATCH_INPUT_CHARS || utf16_len(&after) > MAX_PATCH_INPUT_CHARS {
        return Err(PathError::new(
            "input",
            "Patch input exceeds the 256 KiB limit",
        ));
    }
    let occurrences = text.matches(before).count();
    if occurrences != 1 {
        return Err(PathError::new(
            "stale",
            format!("Expected one match, found {occurrences}"),
        ));
    }
    let digest = Sha256::digest(text.as_bytes());
    let hash: String = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        .chars()
        .take(16)
        .collect();
    let inline_bodies = utf16_len(&text) <= MAX_INLINE_PATCH_BYTES;
    let mut result = json!({
        "path": requested,
        "baseHash": hash,
        "applied": false,
        "edits": [{ "before": before, "after": after }],
        "inlineBodies": inline_bodies,
    });
    if inline_bodies {
        result["before"] = json!(text);
        result["after"] = json!(text.replacen(before, &after, 1));
    }
    Ok(result)
}

/// Runs one file tool. Returns None when the name is not a file tool.
pub fn call_file_tool(
    roots: &[PathBuf],
    name: &str,
    args: &Map<String, Value>,
) -> Option<Result<Value, PathError>> {
    let deadline = Deadline::new();
    let result = match name {
        "list_files" => list_files(roots, &deadline),
        "read_file" => tool_read_file(roots, args),
        "search" => tool_search(roots, args, &deadline),
        "check" => tool_check(roots, args, &deadline),
        "project_metadata" => tool_project_metadata(roots, &deadline),
        "propose_patch" => tool_propose_patch(roots, args),
        _ => return None,
    };
    Some(result)
}
