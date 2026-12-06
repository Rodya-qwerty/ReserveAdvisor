from datetime import date, timedelta
from statistics import linear_regression, mean
from math import ceil, floor, sqrt
import re


def fit(dates, values):
    """Calendar trend with weekday residuals when at least four weeks are present."""
    x = [(day - dates[0]).days for day in dates]
    a, b = linear_regression(x, values)
    weekdays = {day: [] for day in range(7)}
    for day, t, value in zip(dates, x, values):
        weekdays[day.weekday()].append(value - (a * t + b))
    seasonal = len(dates) >= 28 and all(len(v) >= 3 for v in weekdays.values())
    effects = {day: mean(v) if seasonal else 0 for day, v in weekdays.items()}

    def predict(day):
        return max(0, a * (day - dates[0]).days + b + effects[day.weekday()])

    residuals = [value - predict(day) for day, value in zip(dates, values)]
    parameters = 8 if seasonal else 2
    sigma = sqrt(sum(r * r for r in residuals) / max(1, len(dates) - parameters))
    return dict(a=a, b=b, seasonal=seasonal, predict=predict, sigma=sigma,
                center=mean(x), spread=sum((t - mean(x)) ** 2 for t in x))


def report(state, horizon=7):
    if type(horizon) is not int or not 1 <= horizon <= 30:
        raise ValueError("Горизонт прогноза — от 1 до 30 дней")
    plan = {}
    reserved = {}
    waiting = {}
    missing = 0
    for r in state["requests"]:
        if r["status"] == "cancelled":
            continue
        if not r.get("departureAt"):
            missing += 1
            continue
        day = date.fromisoformat(r["departureAt"][:10])
        totals = plan.setdefault(day, dict.fromkeys(state["stock"], 0))
        target = reserved if r["status"] == "reserved" else waiting
        daily = target.setdefault(day, dict.fromkeys(state["stock"], 0))
        for k,n in r["items"].items():
            totals[k] += n
            daily[k] += n
    history = state.get("history", [])
    days = {date.fromisoformat(row["date"]): row["units"] for row in history} if history else plan
    dates = sorted(days)
    source = "history" if history else "plan"
    result = []
    for code,stock in state["stock"].items():
        values = [days[d][code] for d in dates]
        need = sum(r["items"].get(code,0) for r in state["requests"] if r["status"]=="waiting")
        row = dict(code=code,stock=stock,free=state["free"][code],values=values,waiting=need)
        if len(dates)>=3 and dates[-1] < date.max:
            model = fit(dates, values)
            # Existing waiting requests before the forecast must be funded only once.
            backlog = sum(r["items"].get(code, 0) for r in state["requests"]
                          if r["status"] == "waiting" and
                          (not r.get("departureAt") or r["departureAt"][:10] <= str(dates[-1])))
            remaining = max(0, row["free"] - backlog)
            backlog_buy = max(0, backlog - row["free"])
            forecasts = []
            for offset in range(1, min(horizon, (date.max - dates[-1]).days) + 1):
                day = dates[-1] + timedelta(days=offset)
                estimate = model["predict"](day)
                quantity = max(0, ceil(estimate - 1e-9))
                t = (day - dates[0]).days
                error = 1.96 * model["sigma"] * sqrt(
                    1 + 1 / len(dates) + (t - model["center"]) ** 2 / model["spread"])
                planned = plan.get(day, {}).get(code, 0)
                held = reserved.get(day, {}).get(code, 0)
                required = max(quantity, planned)
                uncovered = max(0, required - held)
                purchase = max(0, uncovered - remaining)
                remaining = max(0, remaining - uncovered)
                forecasts.append(dict(date=str(day), quantity=quantity,
                    lower=max(0, min(quantity, floor(estimate - error))),
                    upper=max(quantity, ceil(estimate + error)), planned=planned,
                    reserved=held, required=required, buy=purchase, remaining=remaining))
            row.update(a=round(model["a"], 3), b=round(model["b"], 3),
                       forecast=forecasts[0]["quantity"], next=forecasts[0]["date"],
                       buy=backlog_buy + forecasts[0]["buy"], forecasts=forecasts,
                       totalForecast=sum(p["quantity"] for p in forecasts),
                       totalRequired=sum(p["required"] for p in forecasts),
                       totalBuy=backlog_buy + sum(p["buy"] for p in forecasts),
                       backlog=backlog, backlogBuy=backlog_buy,
                       method="trend-weekday" if model["seasonal"] else "linear",
                       dailyMean=round(mean(values), 1))
            if len(dates) >= 35:
                count = min(14, len(dates) // 5)
                validation = fit(dates[:-count], values[:-count])
                row["validation"] = dict(days=count, mae=round(mean(
                    abs(value - validation["predict"](day))
                    for day, value in zip(dates[-count:], values[-count:])), 2))
        result.append(row)
    return dict(dates=list(map(str,dates)), materials=result, missing=missing,
                source=source, horizon=horizon, observations=len(dates),
                asOf=str(dates[-1]) if dates else None, dataset=state.get("dataset", {}))


def lookup(state,q):
    words = re.findall(r"[\w-]+",q.casefold().replace("ё","е"))
    aliases = {"cord":"шнур","adapter":"адаптер","ont":"терминал"}
    codes = [k for k in state["stock"] if k.casefold() in words or
             any(w.startswith(aliases.get(k.lower(),"#")) for w in words)]
    if any(r["id"].casefold() in words for r in state["requests"]):
        return
    def has(*starts):
        return any(w.startswith(starts) for w in words)
    if has("истор","движ","созда","если","бюдж","чернов"):
        return
    if not codes and not has("остат","склад","материал","товар","свобод","дефиц","налич","запас"):
        return
    rows = []
    for m in report(state)["materials"]:
        if codes and m["code"] not in codes:
            continue
        shortage = max(0,m["waiting"]-m["free"])
        rows.append(dict(title=m["code"],meta=f'Свободно {m["free"]} из {m["stock"]}',
                         detail=f'Занято {m["stock"]-m["free"]} · Не хватает {shortage}'))
    return dict(title="Материалы",summary="По данным текущей смены" if has("получ","дай","вывед") else "Остатки с учётом резервов",rows=rows)
