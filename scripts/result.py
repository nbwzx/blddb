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
    with open("public/data/sourceToUrl.json", "r", encoding="utf-8") as file:
        algs_json = json.load(file)
    result_file = "public/data/sourceToResult.json"
    try:
        with open(result_file, "r", encoding="utf-8") as file:
            result_json = json.load(file)
    except FileNotFoundError:
        result_json = {}

    results = {}
    algs_new = {}

    for name in algs_json:
        search_param = name
        # Use name in result_json first.
        if name in result_json:
            search_param = result_json[name].get("wca_id")
        search_url = f"https://www.worldcubeassociation.org/api/v0/search?q={search_param}"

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
                logger.warning(str(e) + " when opening " + search_url)
                time.sleep(10)

        new_name = name
        for search_result in search_results:
            if search_result.get("name") != name and search_param == name:
                continue

            new_name = search_result.get("name")
            wca_id_text = search_result.get("wca_id")
            # Seed from the previous run so a failed fetch preserves known results.
            result_name = dict(result_json.get(name, {}))
            result_name["wca_id"] = wca_id_text

            records = fetch_blind_records(wca_id_text)
            if records is None:
                logger.warning(f"Keeping previous result for {new_name}")
            else:
                result_name.pop("3bld", None)
                result_name.pop("4bld", None)
                result_name.update(records)

            if new_name not in results:
                results[new_name] = result_name
            else:
                if "3bld" in result_name and (
                    "3bld" not in results[new_name]
                    or result_name["3bld"] < results[new_name]["3bld"]
                ):
                    results[new_name]["wca_id"] = result_name["wca_id"]
                    results[new_name]["3bld"] = result_name["3bld"]
                    results[new_name]["4bld"] = result_name["4bld"]

        logger.info(f"{new_name}: {results.get(new_name)}")
        algs_new[new_name] = algs_json[name]

    results = dict(sorted(results.items()))
    results_json = json.dumps(results, ensure_ascii=False, indent=4)
    with open("public/data/sourceToResult.json", "w", encoding="utf-8") as file:
        file.write(results_json)
    algs_new = dict(sorted(algs_new.items()))
    algs_json_new = json.dumps(algs_new, ensure_ascii=False, indent=4)
    with open("public/data/sourceToUrl.json", "w", encoding="utf-8") as file:
        file.write(algs_json_new)

    logger.info("Results written to JSON files successfully.")


if __name__ == "__main__":
    main()
