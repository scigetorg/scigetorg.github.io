from __future__ import annotations

import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


SCRIPT_PATH = (
    Path(__file__).resolve().parents[1]
    / ".github"
    / "workflows"
    / "write-user-metrics.py"
)
SPEC = importlib.util.spec_from_file_location("write_user_metrics", SCRIPT_PATH)
assert SPEC and SPEC.loader
write_user_metrics = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(write_user_metrics)


CATALOG = {
    "apps": [
        {"id": "musclemap", "path": "musclemap", "title": "MuscleMap", "users": 120},
        {"id": "seedseg", "path": "seedseg", "title": "SeedSeg", "users": 15},
        {"id": "new-tool", "path": "new-tool", "title": "New tool", "users": 0},
    ]
}


def matches(expression: dict, host: str, path: str) -> bool:
    if "orGroup" in expression:
        return any(matches(item, host, path) for item in expression["orGroup"]["expressions"])
    if "andGroup" in expression:
        return all(matches(item, host, path) for item in expression["andGroup"]["expressions"])
    rule = expression["filter"]
    value = {"hostName": host, "pagePath": path}[rule["fieldName"]]
    expected = rule["stringFilter"]["value"]
    if not rule["stringFilter"]["caseSensitive"]:
        value, expected = value.lower(), expected.lower()
    if rule["stringFilter"]["matchType"] == "EXACT":
        return value == expected
    if rule["stringFilter"]["matchType"] == "ENDS_WITH":
        return value.endswith(expected)
    assert rule["stringFilter"]["matchType"] == "BEGINS_WITH"
    return value.startswith(expected)


class BuildMetricsTests(unittest.TestCase):
    def test_summarize_tracking_start_uses_first_reported_date(self) -> None:
        rows = [
            {"dimensionValues": [{"value": "20260714"}]},
            {"dimensionValues": [{"value": "20260715"}]},
        ]

        self.assertEqual(
            write_user_metrics.summarize_tracking_start(rows),
            "2026-07-14",
        )

    def test_summarize_accumulates_multiple_months_and_skips_invalid_rows(self) -> None:
        rows = [
            {"dimensionValues": [{"value": "(not set)"}], "metricValues": [{"value": "99"}]},
            {"dimensionValues": [{"value": "202607"}], "metricValues": [{"value": "35"}]},
            {"dimensionValues": [{"value": "202608"}], "metricValues": [{"value": "40.6"}]},
        ]

        months, cumulative = write_user_metrics.summarize(rows)

        self.assertEqual(cumulative, 76)
        self.assertEqual(
            months,
            [
                {"month": "2026-07", "newUsers": 35, "cumulativeUsers": 35},
                {"month": "2026-08", "newUsers": 41, "cumulativeUsers": 76},
            ],
        )

    def test_users_to_date_uses_all_time_total_users(self) -> None:
        def fake_batch_run_reports(
            token: str,
            property_id: str,
            report_requests: list[dict],
            *,
            session=None,
        ) -> list[list[dict]]:
            del token, property_id, session
            results = []
            for body in report_requests:
                metric_names = [metric["name"] for metric in body.get("metrics", [])]
                dimension_names = [
                    dimension["name"] for dimension in body.get("dimensions", [])
                ]
                date_range = (body.get("dateRanges") or [{}])[0]
                start_date = date_range.get("startDate")
                end_date = date_range.get("endDate")

                if metric_names == ["newUsers"] and dimension_names == ["yearMonth"]:
                    results.append([
                        {
                            "dimensionValues": [{"value": "202607"}],
                            "metricValues": [{"value": "35"}],
                        }
                    ])
                elif metric_names == ["totalUsers"] and dimension_names == [
                    "countryId",
                    "country",
                ]:
                    results.append([])
                elif (
                    metric_names == ["totalUsers"]
                    and start_date == write_user_metrics.EARLIEST_START_DATE
                ):
                    results.append([{"metricValues": [{"value": "75"}]}])
                elif (
                    metric_names == ["totalUsers", "sessions", "screenPageViews"]
                    and start_date == "30daysAgo"
                    and end_date == "yesterday"
                ):
                    results.append([
                        {
                            "metricValues": [
                                {"value": "60"},
                                {"value": "103"},
                                {"value": "250"},
                            ]
                        }
                    ])
                else:
                    self.fail(
                        f"Unexpected report: metrics={metric_names}, "
                        f"dimensions={dimension_names}, start_date={start_date}, end_date={end_date}"
                    )
            return results

        with mock.patch.object(
            write_user_metrics, "batch_run_reports", side_effect=fake_batch_run_reports
        ) as batch_mock:
            metrics = write_user_metrics.build_metrics("token", "property", 30)

        batch_mock.assert_called_once()
        self.assertEqual(metrics["totalUsers"], 75)
        self.assertEqual(metrics["periodUsers"], 60)
        self.assertEqual(metrics["months"][0]["newUsers"], 35)
        self.assertEqual(metrics["months"][0]["cumulativeUsers"], 35)


class ScigetWebappMetricsTests(unittest.TestCase):
    SINGLE_CATALOG = [
        {
            "id": "msk",
            "label": "Musculoskeletal",
            "host": "mskapps.sciget.org",
            "url": "https://mskapps.sciget.org/analytics.json",
        }
    ]

    def load_catalog(self, catalog=CATALOG, status_code=200):
        with (
            mock.patch.object(write_user_metrics, "WEBAPP_CATALOGS", self.SINGLE_CATALOG),
            mock.patch.object(write_user_metrics.requests, "get") as get,
        ):
            get.return_value.status_code = status_code
            get.return_value.json.return_value = catalog
            segments = write_user_metrics.load_webapp_segments()
        get.assert_called_once_with(
            "https://mskapps.sciget.org/analytics.json",
            timeout=60,
            allow_redirects=False,
        )
        return segments

    def test_shared_catalogs_exclude_external_neurodesk_property(self) -> None:
        catalogs = write_user_metrics.WEBAPP_CATALOGS
        ids = {entry["id"] for entry in catalogs}
        expected = {"msk", "microscopy", "preclinical", "dermatology", "dental", "genomics", "datascience"}
        self.assertTrue(expected <= ids)
        self.assertNotIn("neuro", ids)
        for entry in catalogs:
            self.assertTrue(entry["host"].endswith(".sciget.org"))
            self.assertEqual(entry["url"], f"https://{entry['host']}/analytics.json")

    def test_catalog_includes_new_and_zero_usage_apps_with_canonical_ids(self) -> None:
        segments = self.load_catalog()
        self.assertEqual(
            [s["id"] for s in segments],
            ["webapp-msk-musclemap", "webapp-msk-seedseg", "webapp-msk-new-tool"],
        )
        self.assertEqual(segments[0]["url"], "https://mskapps.sciget.org/musclemap/")
        self.assertEqual(segments[0]["name"], "MuscleMap")

    def test_filter_matches_catalog_host_and_paths_without_neighbor_apps(self) -> None:
        for segment in self.load_catalog():
            slug = segment["id"].removeprefix("webapp-msk-")
            expression = write_user_metrics.dimension_filter_for_segment(segment)
            for path in ["/" + slug, "/" + slug + "/", "/" + slug + "/results/index.html"]:
                self.assertTrue(matches(expression, "mskapps.sciget.org", path))
                self.assertFalse(matches(expression, "microscopyapps.sciget.org", path))
                self.assertFalse(matches(expression, "unrelated.org", path))
            for path in ["/", "/" + slug + "-other/", "/other/" + slug]:
                self.assertFalse(matches(expression, "mskapps.sciget.org", path))

    def test_site_totals_count_only_sciget_production_hosts(self) -> None:
        expression = write_user_metrics.production_hosts_filter()
        for host in [
            "sciget.org",
            "www.sciget.org",
            "webapps.sciget.org",
            "mskapps.sciget.org",
            "microscopyapps.sciget.org",
            "play-australia.sciget.org",
            "scigetorg.github.io",
        ]:
            self.assertTrue(matches(expression, host, "/"), host)
        for host in [
            "127.0.0.1",
            "localhost",
            "neurodesk.org",
            "someone.github.io",
            "notsciget.org",
            "sciget.org.example.com",
        ]:
            self.assertFalse(matches(expression, host, "/"), host)

    def test_invalid_catalog_fails_instead_of_publishing_partial_list(self) -> None:
        for catalog in [
            {},
            {"apps": []},
            {"apps": [None]},
            {"apps": [{"title": "Tool", "path": "../tool"}]},
            {"apps": [{"title": "Tool", "path": "/tool"}]},
            {"apps": [{"title": "", "path": "tool"}]},
            {"apps": [{"title": "Bad\nTitle", "path": "tool"}]},
            {"apps": [{"title": "x" * 201, "path": "tool"}]},
            {"apps": [CATALOG["apps"][0], CATALOG["apps"][0]]},
        ]:
            with self.subTest(catalog=catalog), self.assertRaises(ValueError):
                self.load_catalog(catalog)

    def test_catalog_redirects_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self.load_catalog(CATALOG, status_code=302)

    def test_non_numeric_property_id_is_rejected(self) -> None:
        args = SimpleNamespace(property_id="123/../../evil", output="unused", period_days=30, allow_missing_token=False)
        with (
            mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
            mock.patch.object(write_user_metrics, "parse_args", return_value=args),
            mock.patch.object(write_user_metrics, "get_access_token") as get_token,
        ):
            self.assertEqual(write_user_metrics.main(), 1)
        get_token.assert_not_called()

    def test_run_report_rejects_redirects_and_redacts_error_body(self) -> None:
        with mock.patch.object(write_user_metrics.requests, "post") as post:
            post.return_value.status_code = 403
            post.return_value.text = "sensitive-internal-error-body"
            with self.assertRaises(RuntimeError) as ctx:
                write_user_metrics.run_report("secret-token", "123", {})
        self.assertIn("HTTP 403", str(ctx.exception))
        self.assertNotIn("sensitive-internal-error-body", str(ctx.exception))
        _, kwargs = post.call_args
        self.assertIs(kwargs.get("allow_redirects"), False)

    def test_catalog_rejects_oversized_response_and_too_many_apps(self) -> None:
        with (
            mock.patch.object(write_user_metrics, "WEBAPP_CATALOGS", self.SINGLE_CATALOG),
            mock.patch.object(write_user_metrics.requests, "get") as get,
        ):
            get.return_value.status_code = 200
            get.return_value.headers = {"Content-Length": str(6 * 1024 * 1024)}
            with self.assertRaises(ValueError):
                write_user_metrics.load_webapp_segments()

        too_many = {"apps": [{"path": f"app-{i}", "title": f"App {i}"} for i in range(501)]}
        with self.assertRaises(ValueError):
            self.load_catalog(too_many)

    def test_catalog_rejects_oversized_body_without_content_length_header(self) -> None:
        with (
            mock.patch.object(write_user_metrics, "WEBAPP_CATALOGS", self.SINGLE_CATALOG),
            mock.patch.object(write_user_metrics.requests, "get") as get,
        ):
            get.return_value.status_code = 200
            get.return_value.headers = {}
            get.return_value.content = b"x" * (write_user_metrics.MAX_RESPONSE_BYTES + 1)
            with self.assertRaises(ValueError):
                write_user_metrics.load_webapp_segments()

    def test_tracking_start_failure_is_isolated_per_segment(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url="",
                allow_missing_token=False,
            )

            def batch_reports(token, property_id, report_requests, *, session=None):
                del token, property_id, session
                results = []
                for body in report_requests:
                    dimensions = [d["name"] for d in body.get("dimensions", [])]
                    if dimensions == ["date"]:
                        raise RuntimeError("GA4 Data API returned HTTP 500")
                    metrics = [m["name"] for m in body.get("metrics", [])]
                    if metrics == ["totalUsers"] and not dimensions:
                        results.append([{"metricValues": [{"value": "42"}]}])
                    else:
                        results.append([])
                return results

            with (
                mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "get_access_token", return_value="token"),
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(write_user_metrics, "batch_run_reports", side_effect=batch_reports),
            ):
                self.assertEqual(write_user_metrics.main(), 0)
            data = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(len(data["segments"]), 1)
        self.assertIsNone(data["segments"][0]["trackingStartDate"])
        self.assertEqual(data["segments"][0]["totalUsers"], 42)

    def test_main_accepts_adc_credentials_without_json_key(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url="",
                allow_missing_token=False,
            )
            with (
                mock.patch.dict(
                    os.environ,
                    {
                        write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "",
                        write_user_metrics.GOOGLE_APPLICATION_CREDENTIALS_ENV: "/tmp/oidc-creds.json",
                    },
                ),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "get_access_token", return_value="token") as get_token,
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(
                    write_user_metrics,
                    "batch_run_reports",
                    side_effect=lambda _t, _p, reqs, **kw: [[] for _ in reqs],
                ),
            ):
                self.assertEqual(write_user_metrics.main(), 0)
        get_token.assert_called_once_with(None)

    def test_placeholder_does_not_fetch_catalog(self) -> None:
        args = SimpleNamespace(
            property_id="",
            output="unused",
            period_days=30,
            neurodesk_metrics_url=write_user_metrics.NEURODESK_METRICS_URL,
            allow_missing_token=True,
        )
        with (
            mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: ""}),
            mock.patch.object(write_user_metrics, "parse_args", return_value=args),
            mock.patch.object(write_user_metrics, "write_json"),
            mock.patch.object(write_user_metrics.requests, "get") as get,
        ):
            self.assertEqual(write_user_metrics.main(), 0)
        get.assert_not_called()

    def test_period_countries_use_sciget_production_hosts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url="",
                allow_missing_token=False,
            )
            site_filter = write_user_metrics.production_hosts_filter()

            def batch_reports(token, property_id, report_requests, *, session=None):
                del token, property_id, session
                results = []
                for body in report_requests:
                    dimensions = [dimension["name"] for dimension in body.get("dimensions", [])]
                    if dimensions != ["countryId", "country"] or body.get("dimensionFilter") != site_filter:
                        results.append([])
                        continue
                    date_range = (body.get("dateRanges") or [{}])[0]
                    start_date = date_range.get("startDate")
                    end_date = date_range.get("endDate")
                    if start_date == "30daysAgo":
                        self.assertEqual(end_date, "yesterday")
                        users = "12"
                    else:
                        self.assertEqual(end_date, "today")
                        users = "900"
                    results.append([{"dimensionValues": [{"value": "AU"}, {"value": "Australia"}], "metricValues": [{"value": users}]}])
                return results

            with (
                mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "get_access_token", return_value="token"),
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(write_user_metrics, "batch_run_reports", side_effect=batch_reports),
            ):
                self.assertEqual(write_user_metrics.main(), 0)
            data = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(data["periodCountries"], [{"code": "AU", "name": "Australia", "users": 12}])
        self.assertEqual(data["countries"], [{"code": "AU", "name": "Australia", "users": 900}])


class NeurodeskMetricsMergeTests(unittest.TestCase):
    SAMPLE_NEURODESK = {
        "generatedAt": "2026-12-22T04:55:20Z",
        "source": "Google Analytics 4",
        "periodDays": 30,
        "totalUsers": 1000,
        "periodUsers": 200,
        "periodSessions": 300,
        "periodPageViews": 500,
        "months": [
            {"month": "2025-03", "newUsers": 400, "cumulativeUsers": 400},
            {"month": "2025-04", "newUsers": 600, "cumulativeUsers": 1000},
        ],
        "countries": [
            {"code": "US", "name": "United States", "users": 500},
            {"code": "AU", "name": "Australia", "users": 100},
        ],
        "periodCountries": [
            {"code": "US", "name": "United States", "users": 120},
            {"code": "SG", "name": "Singapore", "users": 80},
        ],
        "segments": [
            {
                "id": "play-australia",
                "name": "Play Australia",
                "url": "https://play.neurodesk.cloud.edu.au",
                "description": "Neurodesk Play server in Australia.",
                "trackingStartDate": "2026-07-08",
                "totalUsers": 294,
                "periodUsers": 65,
                "periodSessions": 90,
                "periodPageViews": 140,
                "months": [{"month": "2026-07", "newUsers": 100, "cumulativeUsers": 100}],
                "countries": [{"code": "AU", "name": "Australia", "users": 200}],
            },
            {
                "id": "webapp-vesselboost",
                "name": "VesselBoost",
                "url": "https://webapps.neurodesk.org/vesselboost/",
                "description": "VesselBoost hosted Neurodesk webapp.",
                "trackingStartDate": "2026-07-12",
                "totalUsers": 439,
                "periodUsers": 185,
                "periodSessions": 210,
                "periodPageViews": 310,
                "months": [],
                "countries": [],
            },
        ],
    }

    def test_parse_and_merge_combines_totals_months_countries_and_namespaces_segments(self) -> None:
        neurodesk = write_user_metrics.parse_neurodesk_metrics(self.SAMPLE_NEURODESK, 30)
        sciget = {
            "generatedAt": "2026-12-23T03:06:36Z",
            "totalUsers": 150,
            "periodUsers": 50,
            "periodSessions": 70,
            "periodPageViews": 90,
            "months": [
                {"month": "2025-04", "newUsers": 50, "cumulativeUsers": 50},
                {"month": "2025-05", "newUsers": 100, "cumulativeUsers": 150},
            ],
            "countries": [
                {"code": "AU", "name": "Australia", "users": 80},
                {"code": "DE", "name": "Germany", "users": 70},
            ],
            "periodCountries": [
                {"code": "US", "name": "United States", "users": 30},
                {"code": "AU", "name": "Australia", "users": 20},
            ],
            "segments": [
                {
                    "id": "play-australia",
                    "name": "SCIGET Play Australia",
                    "url": "https://play-australia.sciget.org",
                    "description": "SCIGET Play server in Australia.",
                    "trackingStartDate": None,
                    "totalUsers": 0,
                    "periodUsers": 0,
                    "periodSessions": 0,
                    "periodPageViews": 0,
                    "months": [],
                    "countries": [],
                }
            ],
        }

        merged = write_user_metrics.merge_user_metrics(
            sciget, neurodesk, "2026-12-23T03:06:36Z", 30
        )

        self.assertEqual(merged["includedProperties"], ["sciget.org", "neurodesk.org"])
        self.assertEqual(merged["totalUsers"], 1150)
        self.assertEqual(merged["periodUsers"], 250)
        self.assertEqual(merged["periodSessions"], 370)
        self.assertEqual(merged["periodPageViews"], 590)
        self.assertEqual(
            merged["months"],
            [
                {"month": "2025-03", "newUsers": 400, "cumulativeUsers": 400},
                {"month": "2025-04", "newUsers": 650, "cumulativeUsers": 1050},
                {"month": "2025-05", "newUsers": 100, "cumulativeUsers": 1150},
            ],
        )
        self.assertEqual(
            merged["countries"],
            [
                {"code": "US", "name": "United States", "users": 500},
                {"code": "AU", "name": "Australia", "users": 180},
                {"code": "DE", "name": "Germany", "users": 70},
            ],
        )
        self.assertEqual(
            merged["periodCountries"],
            [
                {"code": "US", "name": "United States", "users": 150},
                {"code": "SG", "name": "Singapore", "users": 80},
                {"code": "AU", "name": "Australia", "users": 20},
            ],
        )
        self.assertEqual(merged["sources"]["sciget"]["totalUsers"], 150)
        self.assertEqual(merged["sources"]["neurodesk"]["totalUsers"], 1000)
        self.assertEqual(
            [s["id"] for s in merged["segments"]],
            ["play-australia", "neurodesk-play-australia", "neurodesk-webapp-vesselboost"],
        )
        self.assertEqual(merged["segments"][1]["name"], "Neurodesk Play Australia")
        self.assertEqual(merged["segments"][2]["name"], "VesselBoost")
        self.assertEqual(
            merged["segments"][2]["url"],
            "https://webapps.neurodesk.org/vesselboost/",
        )

    def test_fetch_neurodesk_metrics_rejects_unapproved_origin_and_redirects(self) -> None:
        with self.assertRaises(ValueError):
            write_user_metrics.fetch_neurodesk_metrics("https://evil.example/data.json", 30)

        with mock.patch.object(write_user_metrics.requests, "get") as get:
            get.return_value.status_code = 302
            with self.assertRaises(ValueError):
                write_user_metrics.fetch_neurodesk_metrics(
                    write_user_metrics.NEURODESK_METRICS_URL, 30
                )
        get.assert_called_once_with(
            write_user_metrics.NEURODESK_METRICS_URL,
            timeout=60,
            allow_redirects=False,
        )

    def test_parse_neurodesk_metrics_rejects_invalid_payloads(self) -> None:
        cases = [
            {**self.SAMPLE_NEURODESK, "unavailable": True},
            {**self.SAMPLE_NEURODESK, "periodDays": 7},
            {**self.SAMPLE_NEURODESK, "months": []},
            {**self.SAMPLE_NEURODESK, "totalUsers": -5},
            {**self.SAMPLE_NEURODESK, "totalUsers": True},
            {
                **self.SAMPLE_NEURODESK,
                "segments": [
                    {
                        **self.SAMPLE_NEURODESK["segments"][0],
                        "url": "https://evil.example/play",
                    }
                ],
            },
            {
                **self.SAMPLE_NEURODESK,
                "segments": [
                    {
                        **self.SAMPLE_NEURODESK["segments"][0],
                        "id": "../bad",
                    }
                ],
            },
        ]
        for payload in cases:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                write_user_metrics.parse_neurodesk_metrics(payload, 30)

    def test_main_fails_closed_when_neurodesk_feed_is_unavailable(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url=write_user_metrics.NEURODESK_METRICS_URL,
                allow_missing_token=False,
            )
            with (
                mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(write_user_metrics, "fetch_neurodesk_metrics", side_effect=ValueError("offline")),
                mock.patch.object(write_user_metrics, "get_access_token") as get_token,
            ):
                self.assertEqual(write_user_metrics.main(), 1)
            self.assertFalse(output.exists())
        get_token.assert_not_called()

    def test_main_merges_neurodesk_metrics_into_output(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url=write_user_metrics.NEURODESK_METRICS_URL,
                allow_missing_token=False,
            )
            parsed_neurodesk = write_user_metrics.parse_neurodesk_metrics(self.SAMPLE_NEURODESK, 30)
            with (
                mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(
                    write_user_metrics, "fetch_neurodesk_metrics", return_value=parsed_neurodesk
                ),
                mock.patch.object(write_user_metrics, "get_access_token", return_value="token"),
                mock.patch.object(
                    write_user_metrics,
                    "batch_run_reports",
                    side_effect=lambda _t, _p, reqs, **kw: [[] for _ in reqs],
                ),
            ):
                self.assertEqual(write_user_metrics.main(), 0)
            data = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(data["includedProperties"], ["sciget.org", "neurodesk.org"])
        self.assertEqual(data["totalUsers"], 1000)
        self.assertIn("neurodesk-play-australia", [s["id"] for s in data["segments"]])
        self.assertIn("neurodesk-webapp-vesselboost", [s["id"] for s in data["segments"]])

    def test_merge_countries_deduplicates_and_upgrades_code_fallback_names(self) -> None:
        validated = write_user_metrics.validate_countries(
            [
                {"code": "us", "name": "", "users": 40},
                {"code": "US", "name": "United States", "users": 10},
                {"code": "XX1", "name": "Invalid", "users": 99},
                {"code": "DE", "name": "Germany", "users": 0},
            ],
            "test.countries",
        )
        self.assertEqual(validated, [{"code": "US", "name": "US", "users": 50}])

        merged = write_user_metrics.merge_countries(
            validated,
            [
                {"code": "us", "name": "United States", "users": 25},
                {"code": "AU", "name": "Australia", "users": 100},
            ],
        )
        self.assertEqual(
            merged,
            [
                {"code": "AU", "name": "Australia", "users": 100},
                {"code": "US", "name": "United States", "users": 75},
            ],
        )

    def test_parse_neurodesk_metrics_does_not_double_prefix_play_segment_name(self) -> None:
        payload = {
            **self.SAMPLE_NEURODESK,
            "segments": [
                {
                    **self.SAMPLE_NEURODESK["segments"][0],
                    "id": "play-europe",
                    "name": "Neurodesk Play Europe",
                }
            ],
        }
        parsed = write_user_metrics.parse_neurodesk_metrics(payload, 30)
        self.assertEqual(parsed["segments"][0]["name"], "Neurodesk Play Europe")



class Ga4BatchAndRetryTests(unittest.TestCase):
    def test_batch_run_reports_chunks_requests_into_batches_of_five(self) -> None:
        session = mock.MagicMock()
        responses = []
        for batch_sizes in (5, 2):
            resp = mock.MagicMock()
            resp.status_code = 200
            resp.headers = {}
            resp.content = json.dumps(
                {"reports": [{"rows": [{"id": idx}]} for idx in range(batch_sizes)]}
            ).encode("utf-8")
            responses.append(resp)
        session.post.side_effect = responses

        report_requests = [{"metrics": [{"name": f"m{i}"}]} for i in range(7)]
        results = write_user_metrics.batch_run_reports(
            "secret-token", "12345", report_requests, session=session
        )

        self.assertEqual(len(results), 7)
        self.assertEqual(session.post.call_count, 2)
        first_url, first_kwargs = session.post.call_args_list[0].args[0], session.post.call_args_list[0].kwargs
        second_kwargs = session.post.call_args_list[1].kwargs
        self.assertEqual(
            first_url,
            "https://analyticsdata.googleapis.com/v1beta/properties/12345:batchRunReports",
        )
        self.assertIs(first_kwargs["allow_redirects"], False)
        self.assertEqual(len(first_kwargs["json"]["requests"]), 5)
        self.assertEqual(len(second_kwargs["json"]["requests"]), 2)

    def test_batch_run_reports_rejects_mismatched_report_count(self) -> None:
        session = mock.MagicMock()
        resp = mock.MagicMock()
        resp.status_code = 200
        resp.headers = {}
        resp.content = json.dumps({"reports": [{"rows": []}]}).encode("utf-8")
        session.post.return_value = resp

        with self.assertRaises(RuntimeError):
            write_user_metrics.batch_run_reports(
                "token", "123", [{"metrics": []}, {"metrics": []}], session=session
            )

    def test_post_ga4_json_retries_429_and_5xx_with_bounded_backoff(self) -> None:
        session = mock.MagicMock()
        resp_429 = mock.MagicMock(status_code=429, headers={"Retry-After": "3"})
        resp_503 = mock.MagicMock(status_code=503, headers={})
        resp_200 = mock.MagicMock(
            status_code=200,
            headers={},
            content=json.dumps({"reports": [{"rows": [{"ok": True}]}]}).encode("utf-8"),
        )
        session.post.side_effect = [resp_429, resp_503, resp_200]

        with mock.patch.object(write_user_metrics.time, "sleep") as sleep_mock:
            rows = write_user_metrics.batch_run_reports(
                "token", "123", [{"metrics": []}], session=session
            )

        self.assertEqual(rows, [[{"ok": True}]])
        self.assertEqual(session.post.call_count, 3)
        # Attempt 0: backoff=1.0, Retry-After=3 -> 3.0; Attempt 1: backoff=2.0 -> 2.0
        self.assertEqual(
            [call.args[0] for call in sleep_mock.call_args_list],
            [3.0, 2.0],
        )

    def test_post_ga4_json_caps_retry_after_and_fails_after_max_retries(self) -> None:
        session = mock.MagicMock()
        session.post.return_value = mock.MagicMock(
            status_code=429,
            headers={"Retry-After": "9999"},
            text="rate-limit-secret-body",
        )

        with (
            mock.patch.object(write_user_metrics.time, "sleep") as sleep_mock,
            self.assertRaises(RuntimeError) as ctx,
        ):
            write_user_metrics.post_ga4_json(
                "token",
                "https://analyticsdata.googleapis.com/v1beta/properties/123:batchRunReports",
                {"requests": []},
                session=session,
                max_retries=2,
            )

        self.assertIn("HTTP 429", str(ctx.exception))
        self.assertNotIn("rate-limit-secret-body", str(ctx.exception))
        self.assertEqual(session.post.call_count, 3)
        self.assertEqual(
            [call.args[0] for call in sleep_mock.call_args_list],
            [write_user_metrics.GA4_MAX_BACKOFF_SECONDS, write_user_metrics.GA4_MAX_BACKOFF_SECONDS],
        )

    def test_post_ga4_json_does_not_retry_non_retryable_4xx(self) -> None:
        session = mock.MagicMock()
        session.post.return_value = mock.MagicMock(status_code=400, headers={}, text="bad-request-body")

        with (
            mock.patch.object(write_user_metrics.time, "sleep") as sleep_mock,
            self.assertRaises(RuntimeError) as ctx,
        ):
            write_user_metrics.post_ga4_json(
                "token",
                "https://analyticsdata.googleapis.com/v1beta/properties/123:batchRunReports",
                {"requests": []},
                session=session,
            )

        self.assertIn("HTTP 400", str(ctx.exception))
        self.assertNotIn("bad-request-body", str(ctx.exception))
        self.assertEqual(session.post.call_count, 1)
        sleep_mock.assert_not_called()

    def test_main_uses_single_session_and_batches_five_reports_per_call(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "metrics.json"
            args = SimpleNamespace(
                property_id="123",
                output=str(output),
                period_days=30,
                neurodesk_metrics_url="",
                allow_missing_token=False,
            )
            fake_session = mock.MagicMock()
            fake_session.__enter__.return_value = fake_session
            fake_session.__exit__.return_value = False

            def fake_post(url, **kwargs):
                reqs = kwargs["json"]["requests"]
                resp = mock.MagicMock(status_code=200, headers={})
                resp.content = json.dumps({"reports": [{"rows": []} for _ in reqs]}).encode("utf-8")
                return resp

            fake_session.post.side_effect = fake_post

            with (
                mock.patch.dict(os.environ, {write_user_metrics.GA4_SERVICE_ACCOUNT_KEY_ENV: "{}"}),
                mock.patch.object(write_user_metrics, "parse_args", return_value=args),
                mock.patch.object(write_user_metrics, "get_access_token", return_value="token"),
                mock.patch.object(write_user_metrics, "load_webapp_segments", return_value=[]),
                mock.patch.object(write_user_metrics.requests, "Session", return_value=fake_session) as session_cls,
            ):
                self.assertEqual(write_user_metrics.main(), 0)

        session_cls.assert_called_once_with()
        # 1 aggregate batch (5 reports) + 1 GA4_SEGMENTS batch (5 reports) = 2 POST calls total
        self.assertEqual(fake_session.post.call_count, 2)
        for call in fake_session.post.call_args_list:
            self.assertTrue(call.args[0].endswith(":batchRunReports"))
            self.assertEqual(len(call.kwargs["json"]["requests"]), 5)

if __name__ == "__main__":
    unittest.main()
