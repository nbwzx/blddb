import json
import requests
import sys
import time

from loguru import logger

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    )
}

# WCA v0 person API: personal_records[eventId].single.best (centiseconds).
PERSON_URL = "https://www.worldcubeassociation.org/api/v0/persons/{wca_id}"
# WCA event id -> output key
BLIND_EVENTS = {"333bf": "3bld", "444bf": "4bld"}


def load_json(path):
    try:
        with open(path, "r", encoding="utf-8") as file:
            return json.load(file)
    except FileNotFoundError:
        return {}


def fetch_blind_records(wca_id, retries=3):
    """Return {"3bld": cs, "4bld": cs} from the WCA v0 person API, or None on failure."""
    url = PERSON_URL.format(wca_id=wca_id)
    last_note = "unknown error"
    for _ in range(retries):
        try:
            response = requests.get(url, headers=HEADERS, timeout=15)
            if response.status_code != 200:
                last_note = f"HTTP {response.status_code}"
                time.sleep(5)
                continue
            records = {}
            personal_records = response.json().get("personal_records") or {}
            for event_id, key in BLIND_EVENTS.items():
                single = (personal_records.get(event_id) or {}).get("single") or {}
                if single.get("best") is not None:
                    records[key] = single["best"]
            return records
        except Exception as e:
            last_note = str(e)
            time.sleep(5)
    logger.warning(f"Person fetch failed for {wca_id}; {last_note}; keeping previous")
    return None


def main():
    logger.remove(0)
    logger.add(sys.stderr, format="{time:HH:mm:ss} | {level} | {message}")
    with open("assets/json/sourceToUrl.json", "r", encoding="utf8") as file:
        algs_json = json.load(file)

    results = load_json("scripts/sourceToResult.json")
    results_444 = load_json("scripts/bigbldSourceToResult.json")

    for name in algs_json:
        search_url = f"https://www.worldcubeassociation.org/api/v0/search?q={name}"
        while True:
            try:
                response = requests.get(search_url, timeout=10, headers=HEADERS)
                if response.status_code == 200:
                    search_results = response.json().get("result")
                    break
                else:
                    logger.warning(
                        f"Request to search URL failed for {name} with status code: {response.status_code}"
                    )
                    time.sleep(10)
            except Exception as e:
                logger.warning(e.__class__.__name__ +
                                " when opening " + search_url)
                time.sleep(10)

        for search_result in search_results:
            if search_result.get("name") != name:
                continue

            wca_id_text = search_result.get("wca_id")
            records = fetch_blind_records(wca_id_text)
            if records is None:
                logger.warning(f"Keeping previous result for {name}")
            else:
                if "3bld" in records:
                    results[name] = records["3bld"]
                if "4bld" in records:
                    results_444[name] = records["4bld"]

        logger.info(
            f"{name}: 333bf: {results.get(name)}, 444bf: {results_444.get(name)}"
        )

    results_json = json.dumps(results, ensure_ascii=False, indent=4)
    with open("scripts/sourceToResult.json", "w", encoding="utf-8") as f:
        f.write(results_json)

    results_444_json = json.dumps(results_444, ensure_ascii=False, indent=4)
    with open("scripts/bigbldSourceToResult.json", "w", encoding="utf-8") as f:
        f.write(results_444_json)

    logger.info("Results written to JSON files successfully.")


if __name__ == "__main__":
    main()
