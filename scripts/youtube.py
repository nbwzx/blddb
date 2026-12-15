import json
import os
import re
import sys
import time
import urllib.parse

import commutator
import gspread as gs
import requests
import scrapetube
from google.auth.exceptions import TransportError
from gspread.exceptions import APIError, SpreadsheetNotFound
from loguru import logger
from requests.exceptions import ConnectionError, ProxyError, ReadTimeout

from tracer import *

import warnings
warnings.filterwarnings("ignore")

MAX_STM = 20
MAX_CELL_LEN = 60
SHORT_LINK_HOSTS = ("bit.ly", "tinyurl.com")


def get_video_description(session, api_key, ctx, video_id):
    """Fetch a video description via the inner next API, or None if absent."""
    while True:
        try:
            response = session.post(
                "https://www.youtube.com/youtubei/v1/next",
                params={"key": api_key},
                json={"context": ctx, "videoId": video_id},
                timeout=10,
            )
            data = response.json()
            stack = [data]
            while stack:
                node = stack.pop()
                if isinstance(node, dict):
                    for key, value in node.items():
                        if key == "attributedDescription" and isinstance(value, dict) and "content" in value:
                            return value["content"]
                        stack.append(value)
                elif isinstance(node, list):
                    stack.extend(node)
            return None
        except Exception as e:
            logger.warning(str(e) + " when getting description of " + video_id)
            time.sleep(10)


def get_inner_context(session, channel_username):
    """Extract the inner API key and client context from a channel page."""
    while True:
        try:
            html = scrapetube.scrapetube.get_initial_data(
                session, "https://www.youtube.com/@" + channel_username + "/videos?view=0&flow=grid")
            api_key = scrapetube.scrapetube.get_json_from_html(html, "innertubeApiKey", 3)
            ctx = json.loads(
                scrapetube.scrapetube.get_json_from_html(html, "INNERTUBE_CONTEXT", 2, '"}},') + '"}}')
            session.headers["X-YouTube-Client-Name"] = "1"
            session.headers["X-YouTube-Client-Version"] = ctx["client"]["clientVersion"]
            return api_key, ctx
        except Exception as e:
            logger.warning(str(e) + " when getting context for " + channel_username)
            time.sleep(10)


def main():
    def crawl_cell(cell: str) -> bool:
        for line in re.split(r'[\n\r]+| if | or | and ', cell.strip("\n\r")):
            if len(line) > MAX_CELL_LEN:
                continue
            alg = commutator.expand(line)
            alg = add_rotation(alg)
            alg = commutator.expand(alg, isInverse=isInverse)
            output_type, code = get_code_auto(alg, edge_ch, corner_ch)
            if output_type in output_types and len(code) > 0 and stm(alg) <= MAX_STM:
                if code not in algs_json[output_type]:
                    algs_json[output_type][code] = []
                is_new = True
                for all_algs in algs_json[output_type][code]:
                    if alg == all_algs[0]:
                        is_new = False
                if is_new:
                    comm = commutator.search(alg)[0]
                    algs_json[output_type][code].append([alg, comm, url_name, video[0], video[1]])
                    if output_type == "edge":
                        position = "-".join([edgeCodeToPos[char]
                                            for char in code])
                    elif output_type == "corner":
                        position = "-".join([cornerCodeToPos[char]
                                            for char in code])
                    elif output_type == "flips":
                        position = edgeCodeToPos[code[0]] + \
                            " & " + edgeCodeToPos[code[1]]
                    elif output_type == "twists" and len(code) == 2:
                        newCode = ["", ""]
                        if corner_ch.index(code[0]) % 3 == 1:
                            newCode[0] = corner_ch[corner_ch.index(code[0]) - 1]
                        if corner_ch.index(code[0]) % 3 == 2:
                            newCode[1] = corner_ch[corner_ch.index(code[0]) - 2]
                        if corner_ch.index(code[1]) % 3 == 1:
                            newCode[0] = corner_ch[corner_ch.index(code[1]) - 1]
                        if corner_ch.index(code[1]) % 3 == 2:
                            newCode[1] = corner_ch[corner_ch.index(code[1]) - 2]
                        position = cornerCodeToPos[newCode[0]] + \
                            " & " + cornerCodeToPos[newCode[1]]
                    elif output_type == "parity":
                        position = "-".join([edgeCodeToPos[char] for char in code[0:2]]) + ", " + "-".join(
                            [cornerCodeToPos[char] for char in code[2:4]])
                    elif output_type == "ltct":
                        position = "-".join([edgeCodeToPos[char] for char in code[0:2]]) + ", " + "-".join(
                            [cornerCodeToPos[char] for char in code[2:4]]) + "[" + cornerCodeToPos[code[4]] + "]"

                    full_list[output_type].append([position, alg, comm, url_name,
                                                   '=HIPERLINK("' + video[1] + '";"' + video[0] + '")'])
                return True
        return False

    # 📍 What are Google Sheets limits? (Quick Answer)

    # Cell Limit: 10 million cells
    # Column Limit: 18278 columns
    # Row Limit: no row limit, depends if you’ve exceeded 10 million cell limit
    # API Limits (Read requests): 300 Per minute per project, 60 Per minute per user per project
    # API Limits (Write requests): 300 Per minute per project, 60 Per minute per user per project
    # File Size Limit: 100MB
    # Query Limit: no set limit but if it’s too complex your sheet will be very slow.

    logger.remove(0)
    # logger.add("scripts/file_main.log", format="{time:HH:mm:ss} | {level} | {message}")
    logger.add(sys.stderr, format="{time:HH:mm:ss} | {level} | {message}")
    output_types = ["edge", "corner", "flips", "twists", "parity", "ltct"]
    isInverse = False
    edge_ch = "ABEFGHCDQRSTIJMNOPKLYZWX"
    corner_ch = "JKLABCGHIDEFXYZWMNRSTOPQ"
    edge_order_buffer = [
        "UF", "UB", "UR", "UL", "FR", "FL", "DF", "DB", "DR", "DL", "BR", "BL"
    ]
    corner_order_buffer = [
        "UFR", "UFL", "UBR", "UBL", "DFR", "DFL", "DBR", "DBL"
    ]
    edge_order = [
        "UB", "UL", "UR", "UF", "LU", "LB", "LF", "LD", "FU", "FL", "FR", "FD",
        "RU", "RF", "RB", "RD", "BU", "BR", "BL", "BD", "DF", "DL", "DR", "DB"
    ]
    corner_order = [
        "UBL", "UBR", "UFL", "UFR", "LUB", "LUF", "LDB", "LDF", "FUL", "FUR", "FDL", "FDR",
        "RUF", "RUB", "RDF", "RDB", "BUR", "BUL", "BDR", "BDL", "DFL", "DFR", "DBL", "DBR"
    ]
    edge_buffer_rank = {pos: i for i, pos in enumerate(edge_order_buffer)}
    corner_buffer_rank = {pos: i for i, pos in enumerate(corner_order_buffer)}
    edge_rank = {pos: i for i, pos in enumerate(edge_order)}
    corner_rank = {pos: i for i, pos in enumerate(corner_order)}
    missing_rank = 10 ** 6
    edgeCodeToPos = {
        "E": "UB",
        "C": "UL",
        "G": "UR",
        "A": "UF",
        "D": "LU",
        "X": "LB",
        "T": "LF",
        "L": "LD",
        "B": "FU",
        "S": "FL",
        "Q": "FR",
        "J": "FD",
        "H": "RU",
        "R": "RF",
        "Z": "RB",
        "P": "RD",
        "F": "BU",
        "Y": "BR",
        "W": "BL",
        "N": "BD",
        "I": "DF",
        "K": "DL",
        "O": "DR",
        "M": "DB"
    }
    cornerCodeToPos = {
        "D": "UBL",
        "G": "UBR",
        "A": "UFL",
        "J": "UFR",
        "E": "LUB",
        "C": "LUF",
        "Q": "LDB",
        "M": "LDF",
        "B": "FUL",
        "L": "FUR",
        "N": "FDL",
        "Y": "FDR",
        "K": "RUF",
        "I": "RUB",
        "Z": "RDF",
        "S": "RDB",
        "H": "BUR",
        "F": "BUL",
        "T": "BDR",
        "P": "BDL",
        "W": "DFL",
        "X": "DFR",
        "O": "DBL",
        "R": "DBR"
    }

    url_file = "public/data/sourceToYoutube.json"
    with open(url_file, "r", encoding="utf-8") as file:
        url_json = json.load(file)

    try:
        gc = gs.service_account_from_dict(
            json.loads(os.environ["SERVICE_ACCOUNT"]))
    except KeyError:
        gc = gs.service_account(filename="scripts/service_account.json")
    gc.set_timeout(60)

    for name in url_json:
        full_list = {}
        for output_type in output_types:
            full_list[output_type] = []
        algs_json = {output_type: {} for output_type in output_types}
        videos = scrapetube.get_channel(channel_username=url_json[name][0])

        video_list = []
        for video in videos:
            video_list.append(
                [
                    video["metadata"]["lockupMetadataViewModel"]["title"]["content"],
                    f"https://www.youtube.com/watch?v={video['contentId']}",
                ]
            )

        logger.info(name)
        logger.info("Total videos: " + str(len(video_list)))
        session = scrapetube.scrapetube.get_session()
        api_key, ctx = get_inner_context(session, url_json[name][0])
        for video in video_list:
            video_id = video[1].split("v=")[1]
            desc = get_video_description(session, api_key, ctx, video_id)
            if not desc:
                continue

            urls = re.findall(r'(https?://[^\s\\\u200b]+)', desc)

            for url_name in urls:
                if "alg.cubing.net" not in url_name and not any(host in url_name for host in SHORT_LINK_HOSTS):
                    continue
                while True:
                    try:
                        resp = url_name
                        for _ in range(5):
                            response = requests.head(resp, verify=False, timeout=10, allow_redirects=False)
                            location = response.headers.get("Location")
                            if not location:
                                break
                            resp = requests.compat.urljoin(resp, location)
                            if not any(host in resp for host in SHORT_LINK_HOSTS):
                                break
                        break
                    except (requests.exceptions.HTTPError, requests.exceptions.ConnectionError) as e:
                        logger.warning(str(e) + " when opening " + url_name)
                        resp = url_name
                        break
                    except Exception as e:
                        logger.warning(str(e) + " when opening " + url_name)
                        time.sleep(10)
                if resp.startswith("https://alg.cubing.net/") and "&puzzle=4x4x4" not in resp and "&puzzle=5x5x5" not in resp:
                    resp_parsed = urllib.parse.unquote(resp).replace(
                        "_", " ").replace("-", "'")
                    isPlus2 = "+2" in resp_parsed.split("alg=")[0].replace(" ", "")
                    text = resp_parsed.split("alg=")[1]
                    last_alg = ""
                    for text_row in text.splitlines():
                        if text_row.replace(" ", "") != "" and not text_row.replace(" ", "").startswith("//"):
                            last_alg = text_row
                    for text_row in text.splitlines():
                        cell = ""
                        if text_row.find("//") == -1:
                            cell = text_row
                        else:
                            cell = text_row[0:text_row.find("//")]
                        isAlg = crawl_cell(cell)
                        if (not isAlg) and text_row.rfind("]") != -1:
                            cell = text_row[text_row.find(
                                "//") + 2:text_row.rfind("]") + 1]
                            isAlg = crawl_cell(cell)
                        for moves in ["R", "U", "D", "R'", "U'", "D'", "R2", "U2", "D2"]:
                            if not isAlg:
                                if isPlus2 and text_row == last_alg:
                                    isAlg = crawl_cell(cell + " " + moves)
                                else:
                                    isAlg = crawl_cell(moves + " " + cell)
                            else:
                                break

        issuccess = False
        while True:
            try:
                spreadsheet = gc.open_by_url(url_json[name][1])
                issuccess = True
                break
            except (TransportError, APIError, ConnectionError, ProxyError, ReadTimeout) as e:
                logger.warning(str(e) + " when opening the spreadsheet.")
                time.sleep(10)
            except (SpreadsheetNotFound, PermissionError) as e:
                logger.error(str(e) + " when opening the spreadsheet.")
                break
        if not issuccess:
            logger.error("Failed to open the spreadsheet.")
            continue
        if len(full_list["edge"]) == 0 and len(full_list["corner"]) == 0:
            logger.error("No algorithms found in the spreadsheet.")
            continue

        while True:
            try:
                worksheets = spreadsheet.worksheets()
                for sheet in worksheets:
                    if sheet.title == "Readme":
                        continue
                    spreadsheet.del_worksheet(sheet)
                break
            except (TransportError, APIError, ConnectionError, ProxyError, ReadTimeout) as e:
                logger.warning(str(e) + " when getting the worksheets. (1)")
                time.sleep(10)
        for title_x in output_types:
            try:
                spreadsheet.add_worksheet(
                    title=title_x, rows=3000, cols=50)
            except:
                pass
        while True:
            try:
                worksheets = spreadsheet.worksheets()
                break
            except (TransportError, APIError, ConnectionError, ProxyError, ReadTimeout) as e:
                logger.warning(str(e) + " when getting the worksheets. (2)")
                time.sleep(10)

        full_list["edge"] = sorted(full_list["edge"], key=lambda x: (
            edge_buffer_rank.get(x[0].split("-")[0], missing_rank), edge_rank.get(x[0].split("-")[1], missing_rank), edge_rank.get(x[0].split("-")[2], missing_rank)))
        full_list["corner"] = sorted(full_list["corner"], key=lambda x: (
            corner_buffer_rank.get(x[0].split("-")[0], missing_rank), corner_rank.get(x[0].split("-")[1], missing_rank), corner_rank.get(x[0].split("-")[2], missing_rank)))
        full_list["flips"] = sorted(full_list["flips"], key=lambda x: (
            edge_buffer_rank.get(x[0].split("&")[0].strip(), missing_rank), edge_rank.get(x[0].split("&")[1].strip(), missing_rank)))
        full_list["twists"] = sorted(full_list["twists"], key=lambda x: (
            corner_buffer_rank.get(x[0].split("&")[0].strip(), missing_rank), corner_rank.get(x[0].split("&")[1].strip(), missing_rank)))
        full_list["parity"] = sorted(full_list["parity"], key=lambda x: (
            edge_buffer_rank.get(x[0].split(",")[0].strip().split("-")[0], missing_rank), edge_rank.get(x[0].split(",")[0].strip().split("-")[1], missing_rank), corner_buffer_rank.get(x[0].split(",")[1].strip().split("-")[0], missing_rank), corner_rank.get(x[0].split(",")[1].strip().split("-")[1], missing_rank)))
        # It has some bugs in columns_auto_size, so I have to do it manually.
        full_list["edge"].insert(
            0, ["Position" + " " * 10, "Alg" + " " * 70, "Commutator" + " " * 20, "Reconstruction Link", "Youtube Link"])
        full_list["corner"].insert(
            0, ["Position" + " " * 15, "Alg" + " " * 70, "Commutator" + " " * 20, "Reconstruction Link", "Youtube Link"])
        full_list["flips"].insert(
            0, ["Position" + " " * 10, "Alg" + " " * 70, "Commutator" + " " * 40, "Reconstruction Link", "Youtube Link"])
        full_list["twists"].insert(
            0, ["Position (cw & ccw)", "Alg" + " " * 90, "Commutator" + " " * 40, "Reconstruction Link", "Youtube Link"])
        full_list["parity"].insert(
            0, ["Position" + " " * 20, "Alg" + " " * 90, "Commutator", "Reconstruction Link", "Youtube Link"])
        full_list["ltct"].insert(
            0, ["Position" + " " * 30, "Alg" + " " * 90, "Commutator", "Reconstruction Link", "Youtube Link"])
        for worksheet in worksheets:
            if worksheet.title in full_list:
                while True:
                    try:
                        worksheet.update(
                            values=full_list[worksheet.title], range_name="A1:ZZ10000", value_input_option='USER_ENTERED')
                        worksheet = worksheet.columns_auto_resize(0, 5)
                        break
                    except (TransportError, APIError, ConnectionError, ProxyError, ReadTimeout) as e:
                        logger.warning(str(e) + " when updating the worksheet.")
                        time.sleep(10)


if __name__ == "__main__":
    main()
