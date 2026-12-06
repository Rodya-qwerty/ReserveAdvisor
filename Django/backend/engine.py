from datetime import date, datetime


def check(ok, message="Проверьте формат заявки и количество материалов"):
    if not ok:
        raise ValueError(message)


def valid(n):
    return type(n) is int and 0 <= n <= 9007199254740991


def prepare(data):
    check(isinstance(data, dict) and isinstance(data.get("stock"), dict)
          and isinstance(data.get("requests"), list), "Нужен входной JSON со stock и requests")
    stock = data["stock"]
    check(len(stock) <= 100, "В наборе может быть до 100 материалов")
    for k,v in stock.items():
        check(k.strip() and valid(v), f"Проверьте остаток материала «{k}». Нужно целое неотрицательное число")
    rows = []
    seen = set()
    check(len(data["requests"]) <= 500, "В наборе может быть до 500 заявок")
    for r in data["requests"]:
        check(isinstance(r, dict))
        key, items, priority = r.get("id"), r.get("items"), r.get("priority")
        check(isinstance(key, str) and key.strip() and key not in seen, "Пустой или повторный ID")
        seen.add(key)
        check(valid(priority) and 1 <= priority <= 3, f"Заявка {key}. Приоритет должен быть 1, 2 или 3")
        check(isinstance(items, dict) and 1 <= len(items) <= 20, f"Заявка {key}. В комплекте должно быть от 1 до 20 позиций")
        for code, qty in items.items():
            check(code in stock, f"Заявка {key}. Для {code} не указан остаток")
            check(valid(qty) and qty > 0, f"Заявка {key}. Количество {code} должно быть целым и больше нуля")
        row = dict(id=key, items=items, priority=priority, status="waiting")
        if r.get("title"):
            check(isinstance(r["title"], str) and len(r["title"]) <= 100)
            row["title"] = r["title"]
        if r.get("departureAt"):
            dt = r["departureAt"]
            check(isinstance(dt,str) and dt.endswith("Z") and "T" in dt)
            datetime.fromisoformat(dt.replace("Z","+00:00"))
            minutes = r.get("prepMinutes",30)
            check(valid(minutes) and minutes <= 1440)
            row.update(departureAt=dt, prepMinutes=minutes)
        rows.append(row)
    state = dict(stock=stock, requests=rows)
    if "history" in data:
        history = data["history"]
        check(isinstance(history, list) and len(history) <= 3660,
              "История должна содержать не более 3660 дневных записей")
        daily = []
        dates = set()
        for entry in history:
            check(isinstance(entry, dict), "Некорректная запись истории")
            day, units = entry.get("date"), entry.get("units")
            check(isinstance(day, str), "Укажите дату истории в формате ГГГГ-ММ-ДД")
            parsed = date.fromisoformat(day)
            check(parsed.isoformat() == day and day not in dates,
                  "Даты истории должны быть уникальными, в формате ГГГГ-ММ-ДД")
            check(isinstance(units, dict) and set(units) == set(stock)
                  and all(valid(n) for n in units.values()),
                  "Для каждого дня истории укажите расход всех материалов, включая нули")
            dates.add(day)
            daily.append(dict(date=day, units=units.copy()))
        state["history"] = sorted(daily, key=lambda entry: entry["date"])
    if "dataset" in data:
        meta = data["dataset"]
        check(isinstance(meta, dict) and isinstance(meta.get("synthetic"), bool),
              "В описании датасета нужен признак synthetic: true или false")
        check(all(isinstance(meta.get(k, ""), str) and len(meta.get(k, "")) <= 500
                  for k in ("name", "description")), "Некорректное описание датасета")
        state["dataset"] = {k: meta[k] for k in ("name", "description", "synthetic") if k in meta}
    return allocate(state)


def allocate(state):
    free = state["stock"].copy()
    rows = state["requests"]
    rows.sort(key=lambda r: (r["priority"],r["id"]))
    for status in ("reserved","waiting"):
        for r in rows:
            if r["status"] != status:
                continue
            if all(free[k] >= n for k,n in r["items"].items()):
                r["status"] = "reserved"
                for k,n in r["items"].items():
                    free[k] -= n
    for r in rows:
        r["deficit"] = {k:n-free[k] for k,n in r["items"].items()
                        if r["status"] == "waiting" and n > free[k]}
    state["free"] = free
    return state


def change(state, action, body):
    if action == "import":
        return prepare(body["data"])
    rows = state["requests"]
    draft = body["draft"] if action == "request" else body
    check(isinstance(draft,dict))
    old = next((r for r in rows if r["id"] == draft["id"]), None)
    if action == "request":
        new = prepare(dict(stock=state["stock"],requests=[draft]))["requests"][0]
        if body["mode"] == "create":
            check(not old and len(rows)<500)
        else:
            check(body["mode"]=="edit" and old and old["status"]!="cancelled")
            if old["items"] == new["items"]:
                new["status"] = old["status"]
                if "warehouseStage" in old:
                    new["warehouseStage"] = old["warehouseStage"]
            else:
                check(not old.get("warehouseStage"))
            rows.remove(old)
        rows.append(new)
    else:
        check(old and old["status"]=="reserved", "Нет активного резерва")
        step = "cancel" if action=="cancel" else body["step"]
        transitions = {(None,"pick"):"picked", ("picked","unpick"):None,
                       ("picked","issue"):"issued", ("issued","return"):"returned",
                       (None,"cancel"):None}
        pair = old.get("warehouseStage"),step
        check(pair in transitions,"Недоступный переход склада")
        old.pop("warehouseStage",None)
        if transitions[pair]:
            old["warehouseStage"] = transitions[pair]
        if step in ("cancel","return"):
            old["status"] = "cancelled"
    return allocate(state)


def export(state):
    return dict(free_stock=state["free"], requests=[
        dict(id=r["id"],status=r["status"],shortages=r["deficit"])
        for r in sorted(state["requests"],key=lambda r:r["id"])])
