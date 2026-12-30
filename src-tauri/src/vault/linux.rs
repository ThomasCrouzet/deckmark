//! Linux credential store on the Secret Service D-Bus API.
//!
//! Released versions stored items through the keyring crate with its
//! sync-secret-service backend. This module talks to the same service
//! directly and keeps the stored form compatible, so an item written by a
//! released version can be read, replaced, and deleted by this build, and
//! an item written by this build can be read by a released version:
//!
//! - the same search attributes (target `default`, service, username) and
//!   the same attributes on new items (plus application `rust-keyring`);
//! - the same default collection and the same fallback for legacy items
//!   without a target attribute;
//! - the same label form;
//! - an unlock before access and a replace in place on save.
//!
//! The session always negotiates Diffie-Hellman encryption. A plain
//! session is never a fallback: when the encrypted session fails, the
//! operation returns an error.

use std::collections::HashMap;

use dbus_secret_service::{EncryptionType, Item, SecretService};

use super::{SecretStore, ERROR_VAULT, SERVICE};

/// Target attribute of the items that released versions stored.
const TARGET: &str = "default";
/// Application attribute of the items that released versions stored.
const APPLICATION: &str = "rust-keyring";
/// Content type of every stored secret.
const CONTENT_TYPE: &str = "text/plain";

/// Secret Service store for Linux.
pub struct SecretServiceStore;

impl SecretServiceStore {
    /// Opens a session with Diffie-Hellman encryption. A plain session is
    /// never used.
    fn connect() -> Result<SecretService, String> {
        SecretService::connect(EncryptionType::Dh).map_err(|_| ERROR_VAULT.to_string())
    }
}

/// Attributes of the service-wide search over all collections.
fn search_attributes(provider: &str) -> HashMap<&str, &str> {
    HashMap::from([
        ("target", TARGET),
        ("service", SERVICE),
        ("username", provider),
    ])
}

/// Attributes of the fallback search for a legacy item without a target
/// attribute in the default collection.
fn legacy_attributes(provider: &str) -> HashMap<&str, &str> {
    HashMap::from([("service", SERVICE), ("username", provider)])
}

/// Attributes of a new item, as released versions stored them.
fn item_attributes(provider: &str) -> HashMap<&str, &str> {
    HashMap::from([
        ("service", SERVICE),
        ("username", provider),
        ("target", TARGET),
        ("application", APPLICATION),
    ])
}

/// Label of a new item, in the form that released versions wrote. The
/// label is display-only and never part of a search, so this form keeps
/// an item written by this build indistinguishable from a released item
/// in the credential store.
fn item_label(provider: &str) -> String {
    format!("{provider}@{SERVICE}:{TARGET} (keyring v3.6.3)")
}

/// Runs `f` on the single item that matches `provider`, if there is one.
///
/// The service-wide search uses the target, service, and username
/// attributes. When it finds nothing, the fallback searches the default
/// collection for a legacy item without a target attribute. More than one
/// match is an error: the store never chooses silently. A locked item is
/// unlocked before access.
///
/// Returns `Ok(None)` when no item matches.
fn with_matching_item<T>(
    service: &SecretService,
    provider: &str,
    f: impl Fn(&Item) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let search = service
        .search_items(search_attributes(provider))
        .map_err(|_| ERROR_VAULT.to_string())?;
    let count = search.unlocked.len() + search.locked.len();
    if count > 1 {
        return Err(ERROR_VAULT.to_string());
    }
    if count == 1 {
        let (item, locked) = if search.unlocked.len() == 1 {
            (&search.unlocked[0], false)
        } else {
            (&search.locked[0], true)
        };
        if locked {
            item.unlock().map_err(|_| ERROR_VAULT.to_string())?;
        }
        return f(item).map(Some);
    }
    let collection = service
        .get_default_collection()
        .map_err(|_| ERROR_VAULT.to_string())?;
    let items = collection
        .search_items(legacy_attributes(provider))
        .map_err(|_| ERROR_VAULT.to_string())?;
    if items.len() > 1 {
        return Err(ERROR_VAULT.to_string());
    }
    match items.first() {
        None => Ok(None),
        Some(item) => {
            item.ensure_unlocked()
                .map_err(|_| ERROR_VAULT.to_string())?;
            f(item).map(Some)
        }
    }
}

impl SecretStore for SecretServiceStore {
    fn set_secret(&self, provider: &str, secret: &str) -> Result<(), String> {
        let service = Self::connect()?;
        match with_matching_item(&service, provider, |item| {
            item.set_secret(secret.as_bytes(), CONTENT_TYPE)
                .map_err(|_| ERROR_VAULT.to_string())
        })? {
            // An existing item is replaced in place.
            Some(()) => Ok(()),
            None => {
                let collection = service
                    .get_default_collection()
                    .map_err(|_| ERROR_VAULT.to_string())?;
                if collection
                    .is_locked()
                    .map_err(|_| ERROR_VAULT.to_string())?
                {
                    collection.unlock().map_err(|_| ERROR_VAULT.to_string())?;
                }
                collection
                    .create_item(
                        &item_label(provider),
                        item_attributes(provider),
                        secret.as_bytes(),
                        true,
                        CONTENT_TYPE,
                    )
                    .map_err(|_| ERROR_VAULT.to_string())?;
                Ok(())
            }
        }
    }

    fn get_secret(&self, provider: &str) -> Result<Option<String>, String> {
        let service = Self::connect()?;
        with_matching_item(&service, provider, |item| {
            let bytes = item.get_secret().map_err(|_| ERROR_VAULT.to_string())?;
            String::from_utf8(bytes).map_err(|_| ERROR_VAULT.to_string())
        })
    }

    fn delete_secret(&self, provider: &str) -> Result<(), String> {
        let service = Self::connect()?;
        // Deleting a missing secret succeeds.
        with_matching_item(&service, provider, |item| {
            item.delete().map_err(|_| ERROR_VAULT.to_string())
        })
        .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    //! Tests against a real Secret Service. They are ignored by default
    //! because they need a private D-Bus session with a secret service and
    //! a temporary HOME. The command in docs/TESTING.md provides both, so
    //! these tests never touch the real keyring of the user. A browser
    //! workflow cannot observe the stored form of an item, which is why
    //! these tests stay isolated.

    use std::collections::HashMap;

    use dbus_secret_service::{Collection, EncryptionType, SecretService};

    use super::*;
    use crate::vault::{SecretStore, ERROR_VAULT, SERVICE};

    /// Connects to the private bus. Panics with the documented command
    /// when no secret service answers.
    fn service() -> SecretService {
        SecretService::connect(EncryptionType::Dh).expect(
            "no Secret Service on this bus: run the private-bus command from docs/TESTING.md",
        )
    }

    fn default_collection(service: &SecretService) -> Collection<'_> {
        let collection = service
            .get_default_collection()
            .expect("default collection");
        collection.ensure_unlocked().expect("unlock collection");
        collection
    }

    /// Creates a raw item in the default collection, like a released
    /// version or a third-party tool would. `target` of `None` makes a
    /// legacy item without a target attribute.
    fn create_raw(
        service: &SecretService,
        provider: &str,
        secret: &str,
        target: Option<&str>,
        application: &str,
    ) {
        let mut attributes: HashMap<&str, &str> = HashMap::from([
            ("service", SERVICE),
            ("username", provider),
            ("application", application),
        ]);
        if let Some(target) = target {
            attributes.insert("target", target);
        }
        default_collection(service)
            .create_item(
                &item_label(provider),
                attributes,
                secret.as_bytes(),
                false,
                CONTENT_TYPE,
            )
            .expect("create raw item");
    }

    /// Removes every item of `provider`, whatever its attributes are.
    fn delete_raw(service: &SecretService, provider: &str) {
        let search = service
            .search_items(HashMap::from([
                ("service", SERVICE),
                ("username", provider),
            ]))
            .expect("search");
        for item in search.unlocked.iter().chain(search.locked.iter()) {
            item.ensure_unlocked().expect("unlock item");
            item.delete().expect("delete item");
        }
    }

    /// Counts the items that the service-wide search of the store matches.
    fn count_matching(service: &SecretService, provider: &str) -> usize {
        let search = service
            .search_items(search_attributes(provider))
            .expect("search");
        search.unlocked.len() + search.locked.len()
    }

    /// Attributes and label of the single item that the service-wide
    /// search of the store matches.
    fn matching_form(service: &SecretService, provider: &str) -> (HashMap<String, String>, String) {
        let search = service
            .search_items(search_attributes(provider))
            .expect("search");
        let mut items = search.unlocked;
        items.extend(search.locked);
        assert_eq!(items.len(), 1, "expected exactly one matching item");
        let item = items.into_iter().next().expect("item");
        (
            item.get_attributes().expect("attributes"),
            item.get_label().expect("label"),
        )
    }

    #[test]
    #[ignore = "needs the private Secret Service bus of docs/TESTING.md"]
    fn round_trip_replaces_in_place_and_deletes() {
        let service = service();
        let store = SecretServiceStore;
        let provider = "test-round-trip";
        delete_raw(&service, provider);

        assert_eq!(store.get_secret(provider).expect("get absent"), None);
        store
            .set_secret(provider, "sk-test-first")
            .expect("set first");
        assert_eq!(
            store.get_secret(provider).expect("get first"),
            Some("sk-test-first".to_string())
        );
        assert_eq!(count_matching(&service, provider), 1);

        // A save replaces the item in place, not with a second item.
        store
            .set_secret(provider, "sk-test-second")
            .expect("set second");
        assert_eq!(count_matching(&service, provider), 1);
        assert_eq!(
            store.get_secret(provider).expect("get second"),
            Some("sk-test-second".to_string())
        );

        store.delete_secret(provider).expect("delete");
        assert_eq!(store.get_secret(provider).expect("get deleted"), None);
        // Deleting a missing secret succeeds.
        store.delete_secret(provider).expect("delete absent");
        assert_eq!(count_matching(&service, provider), 0);
    }

    #[test]
    #[ignore = "needs the private Secret Service bus of docs/TESTING.md"]
    fn new_item_keeps_the_released_form() {
        let service = service();
        let store = SecretServiceStore;
        let provider = "test-released-form";
        delete_raw(&service, provider);

        store.set_secret(provider, "sk-test-form").expect("set");

        // A released version searches target, service and username. The
        // item must carry the attributes and the label it stored, so a
        // released version can read, replace, and delete it.
        let (attributes, label) = matching_form(&service, provider);
        assert_eq!(attributes.get("service").map(String::as_str), Some(SERVICE));
        assert_eq!(
            attributes.get("username").map(String::as_str),
            Some(provider)
        );
        assert_eq!(attributes.get("target").map(String::as_str), Some(TARGET));
        assert_eq!(
            attributes.get("application").map(String::as_str),
            Some(APPLICATION)
        );
        // The literal text of a released version, so a changed format fails.
        assert_eq!(
            label,
            "test-released-form@io.github.thomascrouzet.deckmark.ai:default (keyring v3.6.3)"
        );

        delete_raw(&service, provider);
    }

    #[test]
    #[ignore = "needs the private Secret Service bus of docs/TESTING.md"]
    fn legacy_item_without_target_is_found_and_replaced() {
        let service = service();
        let store = SecretServiceStore;
        let provider = "test-legacy";
        delete_raw(&service, provider);

        // A keyring v1 item has no target attribute and lives in the
        // default collection.
        create_raw(&service, provider, "sk-test-legacy", None, APPLICATION);
        assert_eq!(
            store.get_secret(provider).expect("get legacy"),
            Some("sk-test-legacy".to_string())
        );

        // A save replaces the legacy item in place and adds no target.
        store
            .set_secret(provider, "sk-test-legacy-2")
            .expect("set legacy");
        let attributes = legacy_form(&service, provider);
        assert!(!attributes.contains_key("target"));
        assert_eq!(
            store.get_secret(provider).expect("get replaced"),
            Some("sk-test-legacy-2".to_string())
        );

        store.delete_secret(provider).expect("delete legacy");
        assert_eq!(store.get_secret(provider).expect("get deleted"), None);
    }

    /// Attributes of the single item of `provider` in the default
    /// collection, whatever its target attribute is.
    fn legacy_form(service: &SecretService, provider: &str) -> HashMap<String, String> {
        let collection = default_collection(service);
        let items = collection
            .search_items(HashMap::from([
                ("service", SERVICE),
                ("username", provider),
            ]))
            .expect("search");
        assert_eq!(items.len(), 1, "expected exactly one legacy item");
        items
            .into_iter()
            .next()
            .expect("item")
            .get_attributes()
            .expect("attributes")
    }

    #[test]
    #[ignore = "needs the private Secret Service bus of docs/TESTING.md"]
    fn two_matching_items_are_an_error_and_leak_no_secret() {
        let service = service();
        let store = SecretServiceStore;
        let provider = "test-duplicate";
        delete_raw(&service, provider);
        let secret = "sk-test-duplicate-secret";

        create_raw(&service, provider, secret, Some(TARGET), APPLICATION);
        create_raw(
            &service,
            provider,
            "sk-test-other",
            Some(TARGET),
            "other-client",
        );
        assert_eq!(count_matching(&service, provider), 2);

        // No silent choice between the two items, and no secret in the
        // error text.
        let results = [
            store.get_secret(provider).map(|_| ()),
            store.set_secret(provider, "sk-test-new").map(|_| ()),
            store.delete_secret(provider).map(|_| ()),
        ];
        for result in results {
            let error = result.expect_err("two matches must be an error");
            assert_eq!(error, ERROR_VAULT);
            assert!(!error.contains(secret));
        }
        assert_eq!(count_matching(&service, provider), 2);

        delete_raw(&service, provider);
    }

    #[test]
    #[ignore = "needs the private Secret Service bus of docs/TESTING.md"]
    fn absent_entry_reads_none_and_deletes_ok() {
        let service = service();
        let store = SecretServiceStore;
        let provider = "test-absent";
        delete_raw(&service, provider);

        assert_eq!(store.get_secret(provider).expect("get absent"), None);
        store.delete_secret(provider).expect("delete absent");
    }
}
