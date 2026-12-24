"""Import a bank statement from a CSV file."""

import csv
from decimal import Decimal


def parse_amount(raw):
    """Convert '1,234.50' to a decimal number."""
    return Decimal(raw.replace(",", ""))


def read_statement(path, delimiter=";"):
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle, delimiter=delimiter):
            # Skip the pending operations. They have no booking date.
            if not row["booked"]:
                continue
            yield row["booked"], row["label"], parse_amount(row["amount"])
