"""Read warehouse files into the same input that the allocation engine validates."""
import csv
import io
import json
import re
from pathlib import Path

from .engine import check, prepare


def key(value):
    return re.sub(r"[\W_]+", "", str(value).strip().casefold().replace("ё", "е"))


ALIASES = {
    "sku": ("sku", "code", "material", "material_code", "код", "код материала", "материал", "артикул"),
    "stock": ("stock", "on_hand", "balance", "остаток", "остаток на складе", "запас", "в наличии"),
    "id": ("id", "request", "request_id", "order_id", "заявка", "номер", "номер заявки", "id заявки"),
    "priority": ("priority", "prio", "приоритет"),
    "qty": ("qty", "quantity", "units", "amount", "количество", "кол-во", "потребность", "нужно"),
    "title": ("title", "team", "бригада", "название"),
    "departureAt": ("departureAt", "выезд", "дата выезда"),
    "prepMinutes": ("prepMinutes", "сборка мин"),
}
FIELDS = {key(alias): field for field, aliases in ALIASES.items() for alias in aliases}
LABEL = {"sku":"материал", "stock":"остаток", "id":"номер заявки", "priority":"приоритет",
         "qty":"количество", "title":"бригада", "departureAt":"выезд", "prepMinutes":"время сборки"}


def integer(value, label):
    text = str(value).strip()
    check(re.fullmatch(r"[0-9]{1,16}", text), f"Поле «{label}» должно содержать целое неотрицательное число")
    return int(text)


def unique_pairs(pairs):
    result = {}
    for name, value in pairs:
        check(name not in result, f"Повторяется поле «{name}»")
        result[name] = value
    return result


class Batch:
    def __init__(self):
        self.stock, self.orders, self.extra = {}, {}, {}
        self.has_stock = self.has_requests = False
        self.table_ids = set()

    def add_stock(self, code, n):
        check(isinstance(code, str) and code.strip(), "Не указан код материала")
        check(code not in self.stock, f"Остаток {code} указан дважды")
        self.stock[code] = n
        self.has_stock = True

    def row(self, cells):
        check(isinstance(cells.get("sku"), (str, int)) and not isinstance(cells.get("sku"), bool), "Не указан материал")
        code = str(cells["sku"]).strip()
        check(code, "Не указан материал")
        order = str(cells.get("id") or "").strip()
        stock, qty = cells.get("stock", ""), cells.get("qty", "")
        if stock != "":
            self.add_stock(code, integer(stock, "остаток"))
        if not order:
            check(not any(cells.get(k, "") != "" for k in ("priority","title","departureAt","prepMinutes")),
                  "У строки заявки отсутствует номер")
            if stock == "" and "id" not in cells:
                self.add_stock(code, integer(qty, "остаток"))
            else:
                check(stock != "" and qty == "", "Неясно, к какой заявке относится количество")
            return
        fields = {"priority": integer(cells.get("priority",""), "приоритет")}
        for k in ("title", "departureAt", "prepMinutes"):
            if cells.get(k, "") != "":
                fields[k] = integer(cells[k], LABEL[k]) if k == "prepMinutes" else cells[k]
        check(order not in self.orders or order in self.table_ids, f"Повторный номер {order}")
        self.table_ids.add(order)
        r = self.orders.setdefault(order, dict(id=order, items={}, **fields))
        check(all(r.get(k) == fields.get(k) for k in ("priority","title","departureAt","prepMinutes")),
              f"Для {order} различаются приоритет, бригада или время")
        check(code not in r["items"], f"Позиция {code} повторяется в {order}")
        r["items"][code] = integer(qty, "количество")

    def rows(self, headings, rows):
        fields = [FIELDS.get(key(h)) for h in headings]
        active = [f for f in fields if f]
        check("sku" in active, "Нужен столбец «Материал», SKU или code")
        check(len(set(active)) == len(active), "Два столбца обозначают одно поле")
        check("stock" in active or "qty" in active, "Нужен столбец «Остаток» или «Количество»")
        if "id" in active:
            self.has_requests = True
        for line, row in enumerate(rows, start=2):
            try:
                if not row or all(v == "" for v in row):
                    continue
                check(len(row) == len(headings), "Число ячеек отличается от заголовка")
                self.row({field: v.strip() if isinstance(v,str) else v for field,v in zip(fields,row) if field})
            except ValueError as exc:
                raise ValueError(f"Строка {line}. {exc}") from exc
        return [f"{h} → {LABEL[f]}" if f else f"{h} (пропущено)" for h,f in zip(headings,fields)]

    def read(self, name, raw):
        ext = Path(name).suffix.lower()
        if ext == ".json":
            obj = json.loads(raw, object_pairs_hook=unique_pairs)
            if isinstance(obj, list):
                check(obj and all(isinstance(row,dict) for row in obj), "Нужен список строк с названиями полей")
                headers = list(dict.fromkeys(k for row in obj for k in row))
                return self.rows(headers, ([row.get(k,"") for k in headers] for row in obj))
            check(isinstance(obj, dict) and ("stock" in obj or "requests" in obj), "Нужны поля stock и/или requests либо список строк")
            if "stock" in obj:
                check(isinstance(obj["stock"],dict), "stock должен содержать остатки по кодам")
                self.has_stock = True
                for k,n in obj["stock"].items():
                    self.add_stock(k,n)
            if "requests" in obj:
                self.has_requests = True
                check(isinstance(obj["requests"],list), "requests должен быть списком")
                for r in obj["requests"]:
                    check(isinstance(r,dict) and isinstance(r.get("id"),str), "Не указан номер заявки")
                    check(r["id"] not in self.orders, f"Повторный номер {r['id']}")
                    self.orders[r["id"]] = r
            for k in ("history","dataset"):
                if k in obj:
                    check(k not in self.extra, f"Раздел {k} передан дважды")
                    self.extra[k] = obj[k]
            return [label for k,label in (("stock","stock → остатки"),("requests","requests → заявки"),
                     ("history","history → дневной расход"),("dataset","dataset → описание")) if k in obj]
        check(ext in (".csv",".txt"), "Поддерживаются TXT, CSV и JSON")
        lines = raw.strip().splitlines()
        header = lines[0] if lines else ""
        if ext == ".txt" and any(key(token.partition("=")[0]) in FIELDS and "=" in token
                                 for token in header.split(";")):
            records = []
            for number, line in enumerate(lines,1):
                if not line.strip():
                    continue
                pairs = [token.partition("=") for token in line.split(";")]
                check(all(sep and k.strip() for k,sep,_ in pairs),
                      f"Строка {number}. Запишите каждое поле как имя=значение")
                records.append(unique_pairs((k.strip(),v.strip()) for k,_,v in pairs))
            headers = list(dict.fromkeys(k for record in records for k in record))
            return self.rows(headers, ([record.get(k,"") for k in headers] for record in records))
        # Try just the header so missing cells later cannot alter delimiter detection.
        delimiter = max(("\t",";",",","|"), key=lambda d: len(next(csv.reader([header], delimiter=d))))
        reader = csv.reader(io.StringIO(raw, newline=""), delimiter=delimiter, strict=True)
        return self.rows(next(reader, []), reader)


def preview(files):
    check(isinstance(files, list) and 1 <= len(files) <= 20, "Выберите от 1 до 20 файлов")
    batch, sources, size = Batch(), [], 0
    for file in files:
        check(isinstance(file,dict) and isinstance(file.get("name"),str) and isinstance(file.get("text"),str),
              "Не удалось прочитать файл")
        name, raw = file["name"], file["text"].lstrip("\ufeff")
        size += len(raw.encode("utf-8"))
        check(size <= 2 * 1024**2, "Общий размер файлов превышает 2 МиБ")
        try:
            fields = batch.read(name, raw)
        except (ValueError,csv.Error,RecursionError) as exc:
            raise ValueError(f"{name}. {exc}") from exc
        sources.append({"name":name, "fields":fields})
    check(batch.has_stock, "В наборе нет остатков. Добавьте файл склада вместе с заявками")
    check(batch.has_requests, "В наборе нет раздела заявок. Добавьте таблицу заявок или поле requests")
    data = dict(stock=batch.stock, requests=list(batch.orders.values()), **batch.extra)
    for r in data["requests"]:
        if isinstance(r.get("items"),dict):
            for code in r["items"]:
                check(code in batch.stock, f"Заявка {r['id']}. Для {code} не указан остаток")
    state = prepare(data)
    return dict(data=data, sources=sources, materials=len(batch.stock), requests=len(batch.orders),
                reserved=sum(r["status"]=="reserved" for r in state["requests"]))

