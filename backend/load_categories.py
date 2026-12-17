"""Load the categories and subcategories from Tallman's key attributes workbook.

    uv run --with openpyxl python load_categories.py "Tallman-Key-Attributes-by-Category.xlsx"

One tab per category ("28. Cover Up" in A1), one row per subcategory under the "Subcategory" header:
key attributes (in ask order), "In interview tool?" (Y/N), notes. Safe to run again after the sheet changes:
categories and subcategories are matched by name and keep their ids, so answers stay linked. A filled cell
replaces what is stored; an empty one leaves it (so an edit made in admin stays until the sheet fills that cell).
Nothing is removed: subcategories no longer in the sheet are listed, to remove in admin if they should go.
"""

import asyncio
import os
import re
import sys

from pymongo import AsyncMongoClient


def text(v) -> str:
    return str(v).strip() if v is not None else ""


def read_sheet(path: str) -> list[tuple[str, list[dict]]]:
    """[(category name, [{"name", "key_attributes", "interview" (True/False/None), "notes"}])] in tab order."""
    import openpyxl  # only here: `load` also runs where openpyxl isn't installed, given rows read elsewhere

    out = []
    for ws in openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets:
        rows = list(ws.iter_rows(values_only=True))
        m = rows and re.fullmatch(r"\d+\.\s*(.+)", text(rows[0][0]))
        head = next((i for i, r in enumerate(rows) if text(r[0]) == "Subcategory"), None) if m else None
        if head is None:
            continue  # the "Read me" tab
        subs, seen = [], set()
        for r in rows[head + 1:]:
            r = (*r, None, None, None, None)
            name = text(r[0])
            if not name or name.lower().startswith("new (added by you)") or name.lower() in seen:
                continue
            seen.add(name.lower())
            yn = text(r[2]).upper()[:1]
            subs.append({"name": name, "key_attributes": text(r[1]), "notes": text(r[3]),
                         "interview": True if yn == "Y" else False if yn == "N" else None})
        out.append((m.group(1).strip(), subs))
    return out


async def load(db, tree: list[tuple[str, list[dict]]]) -> str:
    docs = await db.categories.find().to_list()
    tops = {c["name"].lower(): c["_id"] for c in docs if not c.get("parent_id")}
    subs = {(c["parent_id"], c["name"].lower()): c["_id"] for c in docs if c.get("parent_id")}
    n_cat = max((int(c["_id"][4:]) for c in docs if re.fullmatch(r"cat_\d+", c["_id"])), default=0)
    n_sub = max((int(c["_id"][4:]) for c in docs if re.fullmatch(r"sub_\d+", c["_id"])), default=0)
    added = 0
    for name, rows in tree:
        if not (cid := tops.get(name.lower())):
            n_cat += 1
            cid = tops[name.lower()] = f"cat_{n_cat:03d}"
        # The old plain list of product types is now the subcategory documents.
        await db.categories.update_one({"_id": cid}, {"$set": {"name": name}, "$unset": {"subcategories": ""}}, upsert=True)
        for order, x in enumerate(rows, 1):
            sid = subs.pop((cid, x["name"].lower()), None)
            filled = {k: x[k] for k in ("key_attributes", "notes", "interview") if x[k] not in ("", None)}
            if sid:
                await db.categories.update_one({"_id": sid}, {"$set": {"name": x["name"], "order": order, **filled}})
            else:
                n_sub, added = n_sub + 1, added + 1
                await db.categories.insert_one({"_id": f"sub_{n_sub:04d}", "name": x["name"], "parent_id": cid,
                                                "order": order, "interview": False, "key_attributes": "",
                                                "notes": "", **filled})
    left = [k[1] for k in subs]
    ticked = await db.categories.count_documents({"parent_id": {"$ne": None}, "interview": True})
    return (f"{len(tree)} categories, {sum(len(r) for _, r in tree)} subcategories ({added} new, {ticked} interviewed)"
            + (f"; not in the sheet, left as they are: {', '.join(left)}" if left else ""))


async def main(path: str) -> None:
    db = AsyncMongoClient(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"))[
        os.environ.get("MONGODB_DB", "tallman_discovery")]
    print(await load(db, read_sheet(path)))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
