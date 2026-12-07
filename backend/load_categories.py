"""Load the 33 categories and their subcategories from Tallman's placement workbook.

    uv run --with openpyxl python load_categories.py "../Tallman-Subcategory-Placement (1).xlsx"

Reads the "Category tree" sheet ("1. Fall Protection" rows, then that category's
subcategory rows). Safe to run again after the sheet changes: categories are
matched by name and keep their id, so answers stay linked; subcategories are replaced.
"""

import asyncio
import os
import re
import sys

import openpyxl
from pymongo import AsyncMongoClient


def read_tree(path: str) -> list[tuple[str, list[str]]]:
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True)["Category tree"]
    tree: list[tuple[str, list[str]]] = []
    for name, *_ in ws.iter_rows(min_row=4, values_only=True):
        name = str(name or "").strip()
        if m := re.fullmatch(r"\d+\.\s*(.+)", name):
            tree.append((m.group(1), []))
        elif name and tree and name.lower() not in {s.lower() for s in tree[-1][1]}:
            tree[-1][1].append(name)
    return tree


async def main(path: str) -> None:
    tree = read_tree(path)
    db = AsyncMongoClient(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"))[
        os.environ.get("MONGODB_DB", "tallman_discovery")]
    cats = await db.categories.find().to_list()
    existing = {c["name"].lower(): c["_id"] for c in cats}
    n = max((int(c["_id"].split("_")[-1]) for c in cats if c["_id"].split("_")[-1].isdigit()), default=0)
    for name, subs in tree:
        _id = existing.get(name.lower())
        if not _id:
            n += 1
            _id = f"cat_{n:03d}"
        await db.categories.update_one({"_id": _id}, {"$set": {"name": name, "subcategories": subs}}, upsert=True)
    print(f"{len(tree)} categories, {sum(len(s) for _, s in tree)} subcategories")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
