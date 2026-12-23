#!/usr/bin/env python3
"""Generate static monthly user statistics for sciget.org from the GA4 Data API."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import requests


GA4_PROPERTY_ID_ENV = "GA4_PROPERTY_ID"
GA4_SERVICE_ACCOUNT_KEY_ENV = "GA4_SERVICE_ACCOUNT_KEY"
GOOGLE_APPLICATION_CREDENTIALS_ENV = "GOOGLE_APPLICATION_CREDENTIALS"
ANALYTICS_SCOPE = "https://www.googleapis.com/auth/analytics.readonly"
NEURODESK_METRICS_URL = "https://neurodesk.org/data/user-metrics.json"
NEURODESK_SEGMENT_PREFIX = "neurodesk-"
# Earliest date the GA4 Data API accepts; months without data return no rows.
EARLIEST_START_DATE = "2015-08-14"
DEFAULT_PERIOD_DAYS = 30
MAX_RESPONSE_BYTES = 5 * 1024 * 1024
MAX_APPS_PER_CATALOG = 500
MAX_MONTHS = 600
MAX_COUNTRIES = 300
MAX_SEGMENTS = 1000
MAX_DESCRIPTION_LENGTH = 500
MAX_TIMESTAMP_LENGTH = 64

GA4_SEGMENTS: list[dict[str, Any]] = [
    {
        "id": "play-australia",
        "name": "SCIGET Play Australia",
        "url": "https://play-australia.sciget.org",
        "description": "SCIGET Play server in Australia.",
        "hostNames": ["play-australia.sciget.org"],
    },
]

# Only SCIGET-hosted catalogues share this GA4 property.
CATALOG_FILE = Path(__file__).resolve().parents[2] / "src/config/webapp-catalogs.json"
WEBAPP_CATALOGS: list[dict[str, str]] = [
    {**catalog, "url": f"https://{catalog['host']}/analytics.json"}
    for catalog in json.loads(CATALOG_FILE.read_text(encoding="utf-8"))
    if catalog["host"].endswith(".sciget.org")
]

# Site-wide totals only count SCIGET production hosts, excluding localhost and forks.
PRODUCTION_DOMAIN = "sciget.org"
EXTRA_PRODUCTION_HOSTS = ["scigetorg.github.io"]


MAX_TITLE_LENGTH = 200
CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
MONTH_RE = re.compile(r"^\d{4}-(?:0[1-9]|1[0-2])$")
DATE_RE = re.compile(r"^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def sanitize_text(raw: Any, max_length: int = MAX_TITLE_LENGTH) -> str | None:
    if not isinstance(raw, str) or CONTROL_CHAR_RE.search(raw):
        return None
    normalized = " ".join(raw.split())
    if not normalized or len(normalized) > max_length:
        return None
    return normalized


def sanitize_title(raw: Any) -> str | None:
    return sanitize_text(raw, MAX_TITLE_LENGTH)


def parse_non_negative_int(raw: Any, label: str) -> int:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ValueError(f"{label} must be a non-negative integer")
    if isinstance(raw, float) and (raw != raw or raw in (float("inf"), float("-inf"))):
        raise ValueError(f"{label} must be a finite integer")
    value = int(round(raw))
    if value < 0:
        raise ValueError(f"{label} must be non-negative")
    return value


def is_allowed_neurodesk_host(hostname: str) -> bool:
    host = hostname.lower()
    return (
        host == "neurodesk.org"
        or host.endswith(".neurodesk.org")
        or host == "play.neurodesk.cloud.edu.au"
    )


def validate_neurodesk_url(raw: Any, label: str, *, require_root_domain: bool = False) -> str:
    if not isinstance(raw, str) or CONTROL_CHAR_RE.search(raw):
        raise ValueError(f"{label} must be a valid HTTPS URL")
    candidate = raw.strip()
    parsed = urlsplit(candidate)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError(f"{label} must be an HTTPS URL without credentials: {candidate!r}")
    host = parsed.hostname.lower()
    if require_root_domain:
        if host != "neurodesk.org":
            raise ValueError(f"{label} must point to neurodesk.org: {candidate!r}")
    elif not is_allowed_neurodesk_host(host):
        raise ValueError(f"{label} points to an unapproved host: {candidate!r}")
    return candidate


def validate_months(raw: Any, label: str, *, allow_empty: bool = False) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        raise ValueError(f"{label} must be a list")
    if not allow_empty and not raw:
        raise ValueError(f"{label} must be non-empty")
    if len(raw) > MAX_MONTHS:
        raise ValueError(f"{label} exceeds maximum month count ({MAX_MONTHS})")
    seen: set[str] = set()
    by_month: list[tuple[str, int]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError(f"{label} entries must be objects")
        month = entry.get("month")
        if not isinstance(month, str) or not MONTH_RE.fullmatch(month):
            raise ValueError(f"Invalid month in {label}: {month!r}")
        if month in seen:
            raise ValueError(f"Duplicate month in {label}: {month}")
        seen.add(month)
        new_users = parse_non_negative_int(entry.get("newUsers"), f"{label}[{month}].newUsers")
        by_month.append((month, new_users))
    by_month.sort(key=lambda item: item[0])
    months: list[dict[str, Any]] = []
    cumulative = 0
    for month, new_users in by_month:
        cumulative += new_users
        months.append({
            "month": month,
            "newUsers": new_users,
            "cumulativeUsers": cumulative,
        })
    return months


def validate_countries(raw: Any, label: str) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        raise ValueError(f"{label} must be a list")
    if len(raw) > MAX_COUNTRIES:
        raise ValueError(f"{label} exceeds maximum country count ({MAX_COUNTRIES})")
    merged: dict[str, dict[str, Any]] = {}
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError(f"{label} entries must be objects")
        raw_code = entry.get("code")
        if not isinstance(raw_code, str):
            continue
        code = raw_code.strip().upper()
        if len(code) != 2 or not code.isascii() or not code.isalpha():
            continue
        users = parse_non_negative_int(entry.get("users"), f"{label}[{code}].users")
        if users <= 0:
            continue
        raw_name = entry.get("name")
        if raw_name is None or (isinstance(raw_name, str) and not raw_name.strip()):
            name = code
        else:
            name = sanitize_title(raw_name)
            if not name:
                raise ValueError(f"Invalid country name in {label} for {code}")
        existing = merged.get(code)
        if existing:
            existing["users"] += users
        else:
            merged[code] = {"code": code, "name": name, "users": users}
    return sorted(merged.values(), key=lambda item: (-item["users"], item["name"], item["code"]))


def parse_neurodesk_metrics(raw: Any, expected_period_days: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError("Neurodesk metrics payload must be an object")
    if raw.get("unavailable") is True:
        raise ValueError("Neurodesk metrics payload is marked unavailable")

    raw_period_days = parse_non_negative_int(raw.get("periodDays"), "neurodesk.periodDays")
    if raw_period_days != expected_period_days:
        raise ValueError(
            f"Neurodesk periodDays ({raw_period_days}) does not match expected period ({expected_period_days})"
        )

    raw_generated = raw.get("generatedAt")
    generated_at: str | None = None
    if raw_generated is not None:
        generated_at = sanitize_text(raw_generated, MAX_TIMESTAMP_LENGTH)
        if not generated_at:
            raise ValueError("Invalid neurodesk.generatedAt timestamp")

    total_users = parse_non_negative_int(raw.get("totalUsers"), "neurodesk.totalUsers")
    period_users = parse_non_negative_int(raw.get("periodUsers"), "neurodesk.periodUsers")
    period_sessions = parse_non_negative_int(raw.get("periodSessions"), "neurodesk.periodSessions")
    period_page_views = parse_non_negative_int(raw.get("periodPageViews"), "neurodesk.periodPageViews")
    months = validate_months(raw.get("months"), "neurodesk.months", allow_empty=False)
    countries = validate_countries(raw.get("countries"), "neurodesk.countries")
    period_countries = validate_countries(raw.get("periodCountries"), "neurodesk.periodCountries")

    raw_segments = raw.get("segments")
    if not isinstance(raw_segments, list):
        raise ValueError("neurodesk.segments must be a list")
    if len(raw_segments) > MAX_SEGMENTS:
        raise ValueError(f"neurodesk.segments exceeds maximum count ({MAX_SEGMENTS})")

    seen_ids: set[str] = set()
    segments: list[dict[str, Any]] = []
    for entry in raw_segments:
        if not isinstance(entry, dict):
            raise ValueError("neurodesk.segments entries must be objects")
        raw_id = entry.get("id")
        if not isinstance(raw_id, str) or not SLUG_RE.fullmatch(raw_id):
            raise ValueError(f"Invalid neurodesk segment id: {raw_id!r}")
        if raw_id in seen_ids:
            raise ValueError(f"Duplicate neurodesk segment id: {raw_id}")
        seen_ids.add(raw_id)

        name = sanitize_title(entry.get("name"))
        if not name:
            raise ValueError(f"Invalid name for neurodesk segment {raw_id}")
        if raw_id.startswith("play-") and not name.lower().startswith("neurodesk"):
            name = f"Neurodesk {name}"

        url = validate_neurodesk_url(entry.get("url"), f"neurodesk.segments[{raw_id}].url")

        raw_desc = entry.get("description")
        if raw_desc is None or (isinstance(raw_desc, str) and not raw_desc.strip()):
            description = ""
        else:
            description = sanitize_text(raw_desc, MAX_DESCRIPTION_LENGTH)
            if description is None:
                raise ValueError(f"Invalid description for neurodesk segment {raw_id}")

        raw_start = entry.get("trackingStartDate")
        tracking_start: str | None = None
        if raw_start is not None:
            if not isinstance(raw_start, str) or not DATE_RE.fullmatch(raw_start):
                raise ValueError(f"Invalid trackingStartDate for neurodesk segment {raw_id}: {raw_start!r}")
            tracking_start = raw_start

        segments.append({
            "id": f"{NEURODESK_SEGMENT_PREFIX}{raw_id}",
            "name": name,
            "url": url,
            "description": description,
            "source": "neurodesk.org",
            "trackingStartDate": tracking_start,
            "totalUsers": parse_non_negative_int(entry.get("totalUsers"), f"neurodesk.segments[{raw_id}].totalUsers"),
            "periodUsers": parse_non_negative_int(entry.get("periodUsers"), f"neurodesk.segments[{raw_id}].periodUsers"),
            "periodSessions": parse_non_negative_int(
                entry.get("periodSessions", 0), f"neurodesk.segments[{raw_id}].periodSessions"
            ),
            "periodPageViews": parse_non_negative_int(
                entry.get("periodPageViews", 0), f"neurodesk.segments[{raw_id}].periodPageViews"
            ),
            "months": validate_months(entry.get("months", []), f"neurodesk.segments[{raw_id}].months", allow_empty=True),
            "countries": validate_countries(entry.get("countries", []), f"neurodesk.segments[{raw_id}].countries"),
        })

    return {
        "generatedAt": generated_at,
        "periodDays": raw_period_days,
        "totalUsers": total_users,
        "periodUsers": period_users,
        "periodSessions": period_sessions,
        "periodPageViews": period_page_views,
        "months": months,
        "countries": countries,
        "periodCountries": period_countries,
        "segments": segments,
    }


def fetch_neurodesk_metrics(url: str, expected_period_days: int) -> dict[str, Any]:
    validated_url = validate_neurodesk_url(url, "neurodesk_metrics_url", require_root_domain=True)
    response = requests.get(
        validated_url,
        timeout=60,
        allow_redirects=False,
    )
    if response.status_code != 200:
        raise ValueError(
            f"Neurodesk metrics feed {validated_url} returned HTTP {response.status_code}"
        )
    payload = read_bounded_json(
        response, MAX_RESPONSE_BYTES, f"Neurodesk metrics feed {validated_url}"
    )
    return parse_neurodesk_metrics(payload, expected_period_days)


def merge_months(
    primary: list[dict[str, Any]],
    secondary: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    totals: dict[str, int] = {}
    for series in (primary, secondary):
        for entry in series:
            month = entry["month"]
            totals[month] = totals.get(month, 0) + int(entry["newUsers"])
    months: list[dict[str, Any]] = []
    cumulative = 0
    for month in sorted(totals):
        new_users = totals[month]
        cumulative += new_users
        months.append({
            "month": month,
            "newUsers": new_users,
            "cumulativeUsers": cumulative,
        })
    return months


def merge_countries(
    primary: list[dict[str, Any]],
    secondary: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for series in (primary, secondary):
        for entry in series:
            code = entry["code"].upper()
            users = int(entry["users"])
            if users <= 0:
                continue
            name = entry.get("name") or code
            existing = merged.get(code)
            if existing:
                existing["users"] += users
                if existing["name"] == code and name != code:
                    existing["name"] = name
            else:
                merged[code] = {"code": code, "name": name, "users": users}
    return sorted(merged.values(), key=lambda item: (-item["users"], item["name"], item["code"]))


def source_summary(label: str, metrics: dict[str, Any], generated_at: str | None) -> dict[str, Any]:
    return {
        "label": label,
        "generatedAt": generated_at,
        "totalUsers": metrics["totalUsers"],
        "periodUsers": metrics["periodUsers"],
        "periodSessions": metrics["periodSessions"],
        "periodPageViews": metrics["periodPageViews"],
        "months": metrics["months"],
        "countries": metrics["countries"],
        "periodCountries": metrics["periodCountries"],
    }


def merge_user_metrics(
    sciget_data: dict[str, Any],
    neurodesk_data: dict[str, Any],
    generated_at: str,
    period_days: int,
) -> dict[str, Any]:
    sciget_generated = sciget_data.get("generatedAt") or generated_at
    neurodesk_generated = neurodesk_data.get("generatedAt")
    return {
        "generatedAt": generated_at,
        "source": "Google Analytics 4",
        "periodDays": period_days,
        "includedProperties": ["sciget.org", "neurodesk.org"],
        "totalUsers": sciget_data["totalUsers"] + neurodesk_data["totalUsers"],
        "periodUsers": sciget_data["periodUsers"] + neurodesk_data["periodUsers"],
        "periodSessions": sciget_data["periodSessions"] + neurodesk_data["periodSessions"],
        "periodPageViews": sciget_data["periodPageViews"] + neurodesk_data["periodPageViews"],
        "months": merge_months(sciget_data["months"], neurodesk_data["months"]),
        "countries": merge_countries(sciget_data["countries"], neurodesk_data["countries"]),
        "periodCountries": merge_countries(
            sciget_data["periodCountries"], neurodesk_data["periodCountries"]
        ),
        "sources": {
            "sciget": source_summary("sciget.org", sciget_data, sciget_generated),
            "neurodesk": source_summary("neurodesk.org", neurodesk_data, neurodesk_generated),
        },
        "segments": [*sciget_data["segments"], *neurodesk_data["segments"]],
    }


def read_bounded_json(response: Any, max_bytes: int, label: str) -> Any:
    headers = getattr(response, "headers", None)
    if headers is not None and hasattr(headers, "get"):
        content_length = headers.get("Content-Length")
        if isinstance(content_length, str) and content_length.strip().isdigit():
            if int(content_length.strip()) > max_bytes:
                raise ValueError(f"{label} exceeds maximum allowed size ({max_bytes} bytes)")
    raw_content = getattr(response, "content", None)
    if isinstance(raw_content, (bytes, bytearray)):
        if len(raw_content) > max_bytes:
            raise ValueError(f"{label} exceeds maximum allowed size ({max_bytes} bytes)")
        return json.loads(raw_content.decode("utf-8"))
    return response.json()


def load_webapp_segments() -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    for catalog_info in WEBAPP_CATALOGS:
        response = requests.get(
            catalog_info["url"],
            timeout=60,
            allow_redirects=False,
        )
        if response.status_code != 200:
            raise ValueError(
                f"Webapp catalog {catalog_info['url']} returned HTTP {response.status_code}"
            )
        catalog = read_bounded_json(
            response, MAX_RESPONSE_BYTES, f"Webapp catalog {catalog_info['url']}"
        )
        apps = catalog.get("apps") if isinstance(catalog, dict) else None
        if not isinstance(apps, list) or not apps:
            raise ValueError(
                f"Webapp catalog {catalog_info['url']} must contain a nonempty apps list"
            )
        if len(apps) > MAX_APPS_PER_CATALOG:
            raise ValueError(
                f"Webapp catalog {catalog_info['url']} exceeds maximum app count ({MAX_APPS_PER_CATALOG})"
            )

        paths: set[str] = set()
        host = catalog_info["host"]
        catalog_id = catalog_info["id"]
        for app in apps:
            if not isinstance(app, dict):
                raise ValueError(f"Webapp catalog {catalog_info['url']} entries must be objects")
            path, raw_title = app.get("path"), app.get("title")
            if not isinstance(path, str) or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", path):
                raise ValueError(f"Invalid webapp path in {catalog_id}: {path!r}")
            title = sanitize_title(raw_title)
            if not title:
                raise ValueError(f"Invalid or missing webapp title for {catalog_id}/{path}")
            if path in paths:
                raise ValueError(f"Duplicate webapp path in {catalog_id}: {path}")
            paths.add(path)
            segments.append({
                "id": f"webapp-{catalog_id}-{path}",
                "name": title,
                "url": f"https://{host}/{path}/",
                "description": f"{title} hosted SCIGET {catalog_info['label']} webapp.",
                "webappHost": host,
                "webappPath": f"/{path}",
            })
    return segments


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def isoformat_z(value: dt.datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Write public/data/user-metrics.json from the GA4 Data API."
    )
    parser.add_argument(
        "--property-id",
        default=os.environ.get(GA4_PROPERTY_ID_ENV, ""),
        help="GA4 property id (numeric).",
    )
    parser.add_argument(
        "--output",
        default="public/data/user-metrics.json",
        help="Path to the generated JSON file.",
    )
    parser.add_argument(
        "--period-days",
        type=int,
        default=DEFAULT_PERIOD_DAYS,
        help="Trailing days to include in service usage summaries.",
    )
    parser.add_argument(
        "--neurodesk-metrics-url",
        default=NEURODESK_METRICS_URL,
        help="Published neurodesk.org user-metrics.json URL to merge (empty to disable).",
    )
    parser.add_argument(
        "--allow-missing-token",
        action="store_true",
        help="Write an unavailable placeholder instead of failing when credentials are absent.",
    )
    return parser.parse_args()


def public_segment_config(segment: dict[str, Any]) -> dict[str, Any]:
    filters: dict[str, Any] = {"hostNames": segment.get("hostNames", [])}
    page_path_prefix = segment.get("pagePathPrefix")
    if page_path_prefix:
        filters["pagePathPrefix"] = page_path_prefix
    return {
        "id": segment["id"],
        "name": segment["name"],
        "url": segment["url"],
        "description": segment.get("description", ""),
        "filters": dimension_filter_for_segment(segment) if "webappPath" in segment else filters,
    }


def empty_segment(segment: dict[str, Any]) -> dict[str, Any]:
    return {
        **public_segment_config(segment),
        "trackingStartDate": None,
        "totalUsers": 0,
        "periodUsers": 0,
        "periodSessions": 0,
        "periodPageViews": 0,
        "months": [],
        "countries": [],
    }


def empty_metrics(
    generated_at: str,
    period_days: int = DEFAULT_PERIOD_DAYS,
    unavailable: bool = False,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "generatedAt": generated_at,
        "source": "Google Analytics 4",
        "periodDays": period_days,
        "totalUsers": 0,
        "periodUsers": 0,
        "periodSessions": 0,
        "periodPageViews": 0,
        "months": [],
        "countries": [],
        "periodCountries": [],
        "segments": [empty_segment(segment) for segment in GA4_SEGMENTS],
    }
    if unavailable:
        data["unavailable"] = True
    return data


def write_json(path: str, data: dict[str, Any]) -> None:
    output_path = Path(path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(data, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    print(f"Wrote {output_path}")


def get_access_token(service_account_info: dict[str, Any] | None = None) -> str:
    # Imported lazily so placeholder mode works without google-auth installed.
    import google.auth
    from google.oauth2 import service_account
    import google.auth.transport.requests

    if service_account_info is not None:
        credentials = service_account.Credentials.from_service_account_info(
            service_account_info, scopes=[ANALYTICS_SCOPE]
        )
    else:
        credentials, _ = google.auth.default(scopes=[ANALYTICS_SCOPE])
    credentials.refresh(google.auth.transport.requests.Request())
    return credentials.token


def run_report(
    token: str,
    property_id: str,
    body: dict[str, Any],
    start_date: str = EARLIEST_START_DATE,
    end_date: str = "today",
) -> list[dict[str, Any]]:
    response = requests.post(
        f"https://analyticsdata.googleapis.com/v1beta/properties/{property_id}:runReport",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json={
            "dateRanges": [{"startDate": start_date, "endDate": end_date}],
            "limit": 10000,
            **body,
        },
        timeout=60,
        allow_redirects=False,
    )
    if response.status_code != 200:
        raise RuntimeError(
            f"GA4 Data API returned HTTP {response.status_code}"
        )
    payload = read_bounded_json(response, MAX_RESPONSE_BYTES, "GA4 Data API response")
    return payload.get("rows") or []


def string_filter(field_name: str, value: str, match_type: str = "EXACT") -> dict[str, Any]:
    return {
        "filter": {
            "fieldName": field_name,
            "stringFilter": {
                "matchType": match_type,
                "value": value,
                "caseSensitive": False,
            },
        }
    }


def grouped_filter(group_name: str, expressions: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not expressions:
        return None
    if len(expressions) == 1:
        return expressions[0]
    return {group_name: {"expressions": expressions}}


def production_hosts_filter() -> dict[str, Any] | None:
    extra_hosts = {
        host_name
        for segment in GA4_SEGMENTS
        for host_name in segment.get("hostNames", [])
        if host_name != PRODUCTION_DOMAIN and not host_name.endswith("." + PRODUCTION_DOMAIN)
    }
    return grouped_filter("orGroup", [
        string_filter("hostName", PRODUCTION_DOMAIN),
        string_filter("hostName", "." + PRODUCTION_DOMAIN, "ENDS_WITH"),
        *(string_filter("hostName", host_name) for host_name in sorted({*extra_hosts, *EXTRA_PRODUCTION_HOSTS})),
    ])


def dimension_filter_for_segment(segment: dict[str, Any]) -> dict[str, Any] | None:
    if "webappPath" in segment:
        path = segment["webappPath"]
        host = segment["webappHost"]
        return grouped_filter("andGroup", [
            string_filter("hostName", host),
            grouped_filter("orGroup", [
                string_filter("pagePath", path),
                string_filter("pagePath", path + "/", "BEGINS_WITH"),
            ]),
        ])

    expressions: list[dict[str, Any]] = []

    host_filters = [
        string_filter("hostName", host_name)
        for host_name in segment.get("hostNames", [])
        if host_name
    ]
    host_filter = grouped_filter("orGroup", host_filters)
    if host_filter:
        expressions.append(host_filter)

    page_path_prefix = segment.get("pagePathPrefix")
    if page_path_prefix:
        expressions.append(string_filter("pagePath", page_path_prefix, "BEGINS_WITH"))

    return grouped_filter("andGroup", expressions)


def with_dimension_filter(
    body: dict[str, Any],
    dimension_filter: dict[str, Any] | None,
) -> dict[str, Any]:
    if dimension_filter:
        return {**body, "dimensionFilter": dimension_filter}
    return body


def monthly_report(
    token: str,
    property_id: str,
    dimension_filter: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    return run_report(
        token,
        property_id,
        with_dimension_filter(
            {
                "dimensions": [{"name": "yearMonth"}],
                "metrics": [{"name": "newUsers"}],
                "orderBys": [{"dimension": {"dimensionName": "yearMonth"}}],
            },
            dimension_filter,
        ),
    )


def all_time_users_report(
    token: str,
    property_id: str,
    dimension_filter: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    return run_report(
        token,
        property_id,
        with_dimension_filter(
            {
                "metrics": [{"name": "totalUsers"}],
            },
            dimension_filter,
        ),
    )


def tracking_start_report(
    token: str,
    property_id: str,
    dimension_filter: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    return run_report(
        token,
        property_id,
        with_dimension_filter(
            {
                "dimensions": [{"name": "date"}],
                "metrics": [{"name": "screenPageViews"}],
                "metricFilter": {
                    "filter": {
                        "fieldName": "screenPageViews",
                        "numericFilter": {
                            "operation": "GREATER_THAN",
                            "value": {"int64Value": "0"},
                        },
                    }
                },
                "orderBys": [{"dimension": {"dimensionName": "date"}}],
                "limit": "1",
            },
            dimension_filter,
        ),
    )


def country_report(
    token: str,
    property_id: str,
    dimension_filter: dict[str, Any] | None = None,
    start_date: str = EARLIEST_START_DATE,
    end_date: str = "today",
) -> list[dict[str, Any]]:
    return run_report(
        token,
        property_id,
        with_dimension_filter(
            {
                "dimensions": [{"name": "countryId"}, {"name": "country"}],
                "metrics": [{"name": "totalUsers"}],
                "orderBys": [{"metric": {"metricName": "totalUsers"}, "desc": True}],
            },
            dimension_filter,
        ),
        start_date=start_date,
        end_date=end_date,
    )


def period_report(
    token: str,
    property_id: str,
    period_days: int,
    dimension_filter: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    # GA4 date ranges are inclusive on both endpoints, so "<N>daysAgo" through
    # "yesterday" spans exactly N completed calendar days.
    return run_report(
        token,
        property_id,
        with_dimension_filter(
            {
                "metrics": [
                    {"name": "totalUsers"},
                    {"name": "sessions"},
                    {"name": "screenPageViews"},
                ],
            },
            dimension_filter,
        ),
        start_date=f"{period_days}daysAgo",
        end_date="yesterday",
    )


def summarize_countries(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    countries: list[dict[str, Any]] = []
    for row in rows:
        dimensions = row.get("dimensionValues") or [{}, {}]
        code = (dimensions[0].get("value") or "").strip()
        name = (dimensions[1].get("value") or "").strip() if len(dimensions) > 1 else ""
        users = int(round(float((row.get("metricValues") or [{}])[0].get("value") or 0)))
        if len(code) != 2 or not code.isalpha() or users <= 0:
            continue
        countries.append({"code": code.upper(), "name": name or code.upper(), "users": users})
    return countries


def summarize(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    months: list[dict[str, Any]] = []
    cumulative = 0
    for row in rows:
        year_month = (row.get("dimensionValues") or [{}])[0].get("value", "")
        if len(year_month) != 6 or not year_month.isdigit():
            continue
        new_users = int(round(float((row.get("metricValues") or [{}])[0].get("value") or 0)))
        cumulative += new_users
        months.append(
            {
                "month": f"{year_month[:4]}-{year_month[4:]}",
                "newUsers": new_users,
                "cumulativeUsers": cumulative,
            }
        )
    return months, cumulative


def summarize_tracking_start(rows: list[dict[str, Any]]) -> str | None:
    if not rows:
        return None
    value = (rows[0].get("dimensionValues") or [{}])[0].get("value", "")
    if len(value) != 8 or not value.isdigit():
        return None
    return f"{value[:4]}-{value[4:6]}-{value[6:]}"


def metric_value(row: dict[str, Any], index: int) -> int:
    values = row.get("metricValues") or []
    if index >= len(values):
        return 0
    return int(round(float(values[index].get("value") or 0)))


def summarize_period(rows: list[dict[str, Any]]) -> dict[str, int]:
    row = rows[0] if rows else {}
    return {
        "periodUsers": metric_value(row, 0),
        "periodSessions": metric_value(row, 1),
        "periodPageViews": metric_value(row, 2),
    }


def build_metrics(
    token: str,
    property_id: str,
    period_days: int,
    dimension_filter: dict[str, Any] | None = None,
) -> dict[str, Any]:
    months, _ = summarize(monthly_report(token, property_id, dimension_filter))
    all_time_rows = all_time_users_report(token, property_id, dimension_filter)
    total_users = metric_value(all_time_rows[0] if all_time_rows else {}, 0)
    countries = summarize_countries(country_report(token, property_id, dimension_filter))
    period = summarize_period(period_report(token, property_id, period_days, dimension_filter))
    return {
        "totalUsers": total_users,
        **period,
        "months": months,
        "countries": countries,
    }


def main() -> int:
    args = parse_args()
    generated_at = isoformat_z(utc_now())

    key_json = os.environ.get(GA4_SERVICE_ACCOUNT_KEY_ENV, "").strip()
    adc_path = os.environ.get(GOOGLE_APPLICATION_CREDENTIALS_ENV, "").strip()
    property_id = args.property_id.strip()

    if (not key_json and not adc_path) or not property_id:
        missing = (
            GA4_SERVICE_ACCOUNT_KEY_ENV
            if not key_json and not adc_path
            else GA4_PROPERTY_ID_ENV
        )
        if not args.allow_missing_token:
            print(f"{missing} is not set", file=sys.stderr)
            return 1
        print(f"{missing} is not set — writing unavailable placeholder")
        write_json(args.output, empty_metrics(generated_at, args.period_days, unavailable=True))
        return 0

    if not re.fullmatch(r"[0-9]+", property_id):
        print(f"{GA4_PROPERTY_ID_ENV} must contain only ASCII digits", file=sys.stderr)
        return 1

    service_account_info: dict[str, Any] | None = None
    if key_json:
        try:
            service_account_info = json.loads(key_json)
        except json.JSONDecodeError as error:
            print(f"{GA4_SERVICE_ACCOUNT_KEY_ENV} is not valid JSON: {error}", file=sys.stderr)
            return 1

    try:
        segment_configs = [*GA4_SEGMENTS, *load_webapp_segments()]
    except (requests.RequestException, ValueError) as error:
        print(f"Could not load webapp catalog: {error}", file=sys.stderr)
        return 1

    neurodesk_url = getattr(args, "neurodesk_metrics_url", NEURODESK_METRICS_URL).strip()
    neurodesk_metrics: dict[str, Any] | None = None
    if neurodesk_url:
        try:
            neurodesk_metrics = fetch_neurodesk_metrics(neurodesk_url, args.period_days)
        except (requests.RequestException, ValueError) as error:
            print(f"Could not load Neurodesk metrics: {error}", file=sys.stderr)
            return 1
        print(
            f"Neurodesk metrics loaded: {len(neurodesk_metrics['months'])} months, "
            f"{neurodesk_metrics['totalUsers']} users total, "
            f"{len(neurodesk_metrics['segments'])} segments"
        )

    token = get_access_token(service_account_info)
    site_filter = production_hosts_filter()
    aggregate = build_metrics(token, property_id, args.period_days, site_filter)
    aggregate["periodCountries"] = summarize_countries(
        country_report(
            token,
            property_id,
            site_filter,
            start_date=f"{args.period_days}daysAgo",
            end_date="yesterday",
        )
    )
    print(
        f"GA4 metrics export: {len(aggregate['months'])} months, "
        f"{aggregate['totalUsers']} users total, {len(aggregate['countries'])} countries"
    )

    segments = []
    for segment in segment_configs:
        dimension_filter = dimension_filter_for_segment(segment)
        try:
            tracking_start_date = summarize_tracking_start(
                tracking_start_report(token, property_id, dimension_filter)
            )
        except (requests.RequestException, RuntimeError) as error:
            print(
                f"  {segment['id']}: could not determine tracking start date: {error}",
                file=sys.stderr,
            )
            tracking_start_date = None
        segment_metrics = build_metrics(
            token,
            property_id,
            args.period_days,
            dimension_filter,
        )
        print(
            f"  {segment['id']}: {segment_metrics['periodUsers']} users, "
            f"{segment_metrics['periodSessions']} sessions, "
            f"{segment_metrics['periodPageViews']} views in last {args.period_days} days"
        )
        segments.append(
            {
                **public_segment_config(segment),
                "trackingStartDate": tracking_start_date,
                **segment_metrics,
            }
        )

    data = empty_metrics(generated_at, args.period_days)
    data.update(aggregate)
    data["segments"] = segments
    if neurodesk_metrics is not None:
        data = merge_user_metrics(data, neurodesk_metrics, generated_at, args.period_days)
    write_json(args.output, data)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
