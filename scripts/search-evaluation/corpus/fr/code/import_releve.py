"""Importe un relevé bancaire depuis un fichier CSV."""

import csv
from decimal import Decimal


def lire_montant(texte):
    """Convertit « 1 234,50 » en nombre décimal."""
    return Decimal(texte.replace(" ", "").replace(",", "."))


def lire_releve(chemin, separateur=";"):
    with open(chemin, newline="", encoding="utf-8") as fichier:
        for ligne in csv.DictReader(fichier, delimiter=separateur):
            # Ignore les opérations en attente, sans date de comptabilisation.
            if not ligne["date"]:
                continue
            yield ligne["date"], ligne["libelle"], lire_montant(ligne["montant"])
