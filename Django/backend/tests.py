import json
from copy import deepcopy
from datetime import date, timedelta
from django.test import TestCase
from django.conf import settings
from .analytics import report
from .engine import prepare, change


def example(name):
    return json.loads((settings.BASE/"examples"/(name+".json")).read_text(encoding="utf8"))


class Scenario(TestCase):
    def post(self,path,**data):
        return self.client.post("/api/"+path,dict(version=1,**data),content_type="application/json")

    def test_reference(self):
        self.assertEqual(self.client.get("/api/export").json(),example("expected_before_cancel"))
        self.assertEqual(self.post("reservations/cancel",id="R101").status_code,200)
        self.assertEqual(self.client.get("/api/export").json(),example("expected_after_cancel_R101"))
        self.assertEqual(self.post("import",data=example("demo")).status_code,409)

    def test_rejection(self):
        for bad in [None,example("expected_before_cancel"),dict(stock={"a":-1},requests=[])]:
            self.assertEqual(self.post("import",data=bad).status_code,422)
        self.assertEqual(self.client.get("/api/export").json(),example("expected_before_cancel"))

    def test_words(self):
        for q in ["Хочу получить остатки CORD","сколько шнуров?", "Покажи cord"]:
            self.assertEqual(self.post("assistant",question=q).json()["rows"][0]["meta"],"Свободно 2 из 6")
        self.assertTrue(self.post("assistant",question="Почему R102 ждёт?").json()["rows"])

    def test_trend(self):
        self.assertNotIn("forecast",self.client.get("/api/analytics").json()["materials"][0])
        self.assertEqual(self.post("import",data=example("trend")).status_code,200)
        m=self.client.get("/api/analytics").json()["materials"][0]
        self.assertEqual((m["forecast"],m["buy"]),(10,9))
        self.assertEqual(len(self.client.get("/api/materials.csv").content.splitlines()),22)

    def test_page(self):
        self.assertEqual(self.client.get("/").status_code,200)
        self.assertEqual(self.client.get("/analytics.js").status_code,200)

    def test_limits(self):
        data=dict(stock={str(i):500 for i in range(100)},requests=[
            dict(id=str(i),priority=1,items={str(j):1 for j in range(20)}) for i in range(500)])
        self.assertEqual(self.post("import",data=data).status_code,200)
        self.assertEqual(self.client.get("/api/export").json()["free_stock"]["0"],0)

    def test_locked_kit(self):
        self.assertEqual(self.post("warehouse",id="R101",step="pick").status_code,200)
        self.assertEqual(self.client.post("/api/reservations/cancel",dict(version=2,id="R101"),content_type="application/json").status_code,422)

    def test_whole_kit(self):
        data=dict(stock={"A":1,"B":0},requests=[
            dict(id="a",priority=1,items={"A":1,"B":1}),dict(id="b",priority=2,items={"A":1})])
        result=self.post("import",data=data).json()["state"]
        self.assertEqual(result["requests"][0]["deficit"],{"A":1,"B":1})
        self.assertEqual(result["requests"][1]["status"],"reserved")

    def test_csrf(self):
        from django.test import Client
        browser=Client(enforce_csrf_checks=True)
        browser.get("/")
        result=browser.post("/api/import",dict(version=1,data=example("demo")),
                            content_type="application/json",HTTP_X_CSRFTOKEN=browser.cookies["csrftoken"].value)
        self.assertEqual(result.status_code,200)

    def test_duplicate(self):
        data=example("demo")
        data["requests"].append(data["requests"][0])
        self.assertEqual(self.post("import",data=data).status_code,422)


class Forecast(TestCase):
    def series(self, values, stock=0, requests=None):
        return prepare(dict(stock={"A":stock}, requests=requests or [], history=[
            dict(date=str(date(2026,1,1)+timedelta(days=i)), units={"A":n})
            for i,n in enumerate(values)]))

    def test_future_calendar_days_and_horizons(self):
        state = self.series([2,4,6,8,10])
        for horizon in (3,7,14,30):
            result = report(state,horizon)
            row = result["materials"][0]
            self.assertEqual(len(row["forecasts"]),horizon)
            self.assertEqual(row["forecasts"][0]["date"],"2026-01-06")
            self.assertEqual(row["forecasts"][-1]["quantity"],10+2*horizon)
            self.assertEqual(row["totalForecast"],sum(range(12,12+2*horizon,2)))

    def test_stock_is_consumed_once_and_known_reservations_are_not_bought_twice(self):
        request = dict(id="future",priority=1,departureAt="2026-01-04T10:00:00Z",items={"A":10})
        state = self.series([10,10,10],stock=25,requests=[request])
        row = report(state,3)["materials"][0]
        self.assertEqual([p["buy"] for p in row["forecasts"]],[0,0,5])
        self.assertEqual(row["totalBuy"],5)
        # The historical rows never reserve today's stock.
        self.assertEqual(state["free"]["A"],15)

    def test_large_known_order_is_a_floor_for_demand(self):
        request = dict(id="future",priority=1,departureAt="2026-01-04T10:00:00Z",items={"A":50})
        row = report(self.series([10,10,10],stock=0,requests=[request]),3)["materials"][0]
        self.assertEqual(row["forecasts"][0]["required"],50)
        self.assertEqual(row["totalBuy"],70)

    def test_undated_backlog_is_counted_once(self):
        request = dict(id="backlog",priority=1,items={"A":7})
        row = report(self.series([10,10,10],stock=5,requests=[request]),3)["materials"][0]
        self.assertEqual((row["backlogBuy"],row["totalBuy"]),(2,32))

    def test_declining_and_zero_demand_remain_nonnegative(self):
        for values in ([6,3,0],[0,0,0]):
            row=report(self.series(values),14)["materials"][0]
            for point in row["forecasts"]:
                self.assertTrue(0 <= point["lower"] <= point["quantity"] <= point["upper"])
                self.assertEqual(point["quantity"],0)

    def test_sparse_observations_use_calendar_distance(self):
        state = prepare(dict(stock={"A":0},requests=[],history=[
            dict(date=f"2026-01-{day:02}",units={"A":day*2}) for day in (1,4,10)]))
        self.assertEqual(report(state,3)["materials"][0]["forecast"],22)

    def test_synthetic_sample_and_history_survive_workspace_mutations(self):
        data = example("synthetic-history")
        state = prepare(data)
        original = deepcopy(state)
        result = report(state,14)
        self.assertEqual((result["source"],result["observations"],len(result["materials"])),("history",120,6))
        self.assertTrue(result["dataset"]["synthetic"])
        for row in result["materials"]:
            self.assertEqual(row["method"],"trend-weekday")
            self.assertEqual(row["validation"]["days"],14)
            self.assertLess(row["validation"]["mae"],6)
        self.assertEqual(state,original)
        reserved=next(r for r in state["requests"] if r["status"]=="reserved")
        updated=change(state,"cancel",dict(id=reserved["id"]))
        self.assertEqual(updated["history"],data["history"])
        self.assertEqual(updated["dataset"],data["dataset"])

    def test_bad_history_is_rejected_without_overwriting_workspace(self):
        for edit in ("duplicate","negative","unknown","date","missing","boolean"):
            data=example("synthetic-history")
            if edit=="duplicate": data["history"].append(data["history"][0])
            elif edit=="negative": data["history"][0]["units"]["CORD"]=-1
            elif edit=="unknown": data["history"][0]["units"]["UNKNOWN"]=1
            elif edit=="date": data["history"][0]["date"]="2026-02-30"
            elif edit=="missing": del data["history"][0]["units"]["CORD"]
            else: data["history"][0]["units"]["CORD"]=True
            response=self.client.post("/api/import",dict(version=1,data=data),content_type="application/json")
            self.assertEqual(response.status_code,422,edit)
        self.assertEqual(self.client.get("/api/export").json(),example("expected_before_cancel"))

    def test_api_horizon_csv_and_download(self):
        sample=self.client.get("/api/sample").json()
        download=self.client.get("/api/sample.json")
        self.assertEqual(download.status_code,200)
        self.assertEqual(json.loads(download.content),sample)
        self.assertIn('filename="trend120.json"',download["Content-Disposition"])
        self.assertEqual(self.client.post("/api/import",dict(version=1,data=sample),content_type="application/json").status_code,200)
        for horizon in (3,7,14,30):
            result=self.client.get(f"/api/analytics?horizon={horizon}")
            self.assertEqual(result.status_code,200)
            self.assertEqual(len(result.json()["materials"][0]["forecasts"]),horizon)
        for horizon in ("0","31","abc"):
            self.assertEqual(self.client.get(f"/api/analytics?horizon={horizon}").status_code,422)
        csv=self.client.get("/api/materials.csv").content.decode("utf-8-sig")
        self.assertIn("consumed_units",csv.splitlines()[0])
        self.assertEqual(len(csv.splitlines()),961)
        self.assertEqual(self.client.get("/api/analytics?version=1").status_code,409)

    def test_large_example_all_materials_and_horizons(self):
        data=example("trend120")
        self.assertEqual((len(data["requests"]),len(data["history"]),len(data["stock"])),(480,120,8))
        self.assertEqual(len({r["id"] for r in data["requests"]}),480)
        state=prepare(data)
        original=deepcopy(state)
        for horizon in (3,7,14,30):
            result=report(state,horizon)
            for material in result["materials"]:
                self.assertEqual(material["method"],"trend-weekday")
                self.assertEqual(len(material["forecasts"]),horizon)
                self.assertEqual(material["forecasts"][0]["date"],"2026-12-06")
                self.assertEqual(material["totalBuy"],material["backlogBuy"]+sum(p["buy"] for p in material["forecasts"]))
                for point in material["forecasts"]:
                    self.assertTrue(0 <= point["lower"] <= point["quantity"] <= point["upper"])
                    self.assertEqual(point["required"],max(point["quantity"],point["planned"]))
        self.assertEqual(state,original)
