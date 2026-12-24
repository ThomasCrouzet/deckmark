#!/bin/sh
# Envoie un fichier. Recommence avec un délai plus long après chaque échec.
set -eu

essai=1
delai=2
until curl --fail --silent --upload-file "$1" "$2"; do
	if [ "$essai" -ge 5 ]; then
		echo "échec de l'envoi après $essai essais" >&2
		exit 1
	fi
	sleep "$delai"
	essai=$((essai + 1))
	delai=$((delai * 2))
done
