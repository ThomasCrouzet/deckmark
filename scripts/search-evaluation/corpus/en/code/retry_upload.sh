#!/bin/sh
# Upload one file. Try again with a longer delay after each failure.
set -eu

attempt=1
delay=2
until curl --fail --silent --upload-file "$1" "$2"; do
	if [ "$attempt" -ge 5 ]; then
		echo "upload failed after $attempt attempts" >&2
		exit 1
	fi
	sleep "$delay"
	attempt=$((attempt + 1))
	delay=$((delay * 2))
done
