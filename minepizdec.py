from __future__ import annotations

import ctypes
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET


WORK_DIR = Path(__file__).resolve().parent
PHONE_PROMPT = "Введите номер телефона: "
RED = "\033[31m"
RESET = "\033[0m"
BANNER = r"""
            .=*%%@@@@@@@@@@@@@@%%*=.
       .=#@@@@@@@@@@@@@@@@@@@@@@@@@@@@#=.
    .+@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@+.
   %@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%
 *@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@*
%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
 .%@@@@@#=-...:=#@@@@@@@@@@@@@@#=-...-=#@@@@@%.
- +@@*. :=+=.      -%@@@@@@%-      .=+=: .*@@+.:
  -@*#@@@@@@@@%.      *@@*      .%@@@@@@@@#*@:
= :@@@@@@@@@@@@@@*     **     +@@@@@@@@@@@@@@: =
=%@@@#%@@@@@@@%@@@@%+*@@@@++%@@@@%%@@@@@@##@@@%=
@@@@*-@@@@@.     .%@@@@@@@@@@%:     :@@@@@-*@@@@
@@@@%%@@@@:        %@@*@@*@@%        :@@@@#%@@@@
@@@@@@@*+=+++=-. =@@@@:@@.@@@@= .-=+++++*@@@@@@@
@@@@@@@@@@@@@@@@@@@@@=+@@+=@@@@@@@@@@@@@@@@@@@@@
@@@@@#@@@@@@@@@@@@#:@@@@@@@@.#@@@@@@@@@@@@#@@@@@
@@@+ =@@@@@@@@@@@@#@@@@@@@@@@#@@@@@@@@@@@@= +@@@
@%.  :@@@@@@@@@@@@@%@@@@@@@@%@@@@@@@@@@@@@:  .%@
%:    .*@@@@@@%=      #@@#      -%@@@@@@*.    :%
#                                              *
%.                                            :%
#@:                                          :@#
 .@@*           -*%#:      :#%*-           +@@.
  .@@@@@@%@@@@-     :+@@@@+:     =@@@@@@@@@@@
   +@@@@@@@@@@@*               .+@@@@@@@@@@@+
   -@@@@@@@@@@@@@@#:        :#@@@@@@@@@@@@@@-
    #@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@#
    :@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@.
     :@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@:
      :%@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@%.
        +@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@+
          -%@@@@@@@@@@@@@@@@@@@@@@@@#-
             #@@@@@@@@@@@@@@@@@@@@#
"""

NS = {
    "main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "pkg": "http://schemas.openxmlformats.org/package/2006/relationships",
}

PRIMARY_FIELDS = {
    "name": ("ФИО",),
    "phone": ("Мобильный телефон", "№ карты"),
    "address": ("Адрес регистрации", "Срок действия"),
    "birth": ("Дата рождения",),
}


def configure_output() -> None:
    if sys.platform.startswith("win"):
        kernel32 = ctypes.windll.kernel32
        kernel32.SetConsoleCP(65001)
        kernel32.SetConsoleOutputCP(65001)

    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8")
            except OSError:
                pass


def line(text: str = "") -> None:
    print(text)


def normalize_text(value: object) -> str:
    text = str(value or "")
    text = text.replace("\t", "").replace("\r", " ").replace("\n", " ")
    return " ".join(text.split()).strip()


def normalize_digits(value: object) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())


def column_name(cell_ref: str) -> str:
    return "".join(ch for ch in cell_ref if ch.isalpha())


def column_index(column_letters: str) -> int:
    index = 0
    for letter in column_letters:
        index = index * 26 + ord(letter.upper()) - 64
    return index - 1


def list_workbooks() -> list[Path]:
    result: list[Path] = []
    for path in sorted(WORK_DIR.glob("*.xlsx"), key=lambda item: item.name.lower()):
        if path.name.startswith("~$"):
            continue
        if path.is_file():
            result.append(path)
    return result


def cell_value(cell: ET.Element, shared: list[str]) -> str:
    cell_type = cell.attrib.get("t")
    value_node = cell.find("main:v", NS)
    inline_node = cell.find("main:is", NS)

    if cell_type == "inlineStr" and inline_node is not None:
        return "".join(node.text or "" for node in inline_node.findall(".//main:t", NS))

    if value_node is None:
        return ""

    raw = value_node.text or ""
    if cell_type == "s":
        try:
            return shared[int(raw)]
        except (ValueError, IndexError):
            return raw
    return raw


def read_shared_strings(archive: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in archive.namelist():
        return []

    root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    values: list[str] = []
    for item in root.findall("main:si", NS):
        values.append("".join(node.text or "" for node in item.findall(".//main:t", NS)))
    return values


def first_sheet_path(archive: zipfile.ZipFile) -> tuple[str, str] | None:
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    rel_map = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels.findall("pkg:Relationship", NS)}

    sheet = workbook.find("main:sheets/main:sheet", NS)
    if sheet is None:
        return None

    sheet_name = sheet.attrib.get("name", "Лист1")
    rel_id = sheet.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
    if not rel_id:
        return None

    target = rel_map.get(rel_id)
    if not target:
        return None

    return sheet_name, "xl/" + target


def parse_first_sheet(book_path: Path) -> list[dict[str, str]]:
    try:
        with zipfile.ZipFile(book_path) as archive:
            sheet_info = first_sheet_path(archive)
            if sheet_info is None:
                return []

            sheet_name, sheet_path = sheet_info
            shared = read_shared_strings(archive)
            root = ET.fromstring(archive.read(sheet_path))
    except (
        FileNotFoundError,
        PermissionError,
        OSError,
        zipfile.BadZipFile,
        ET.ParseError,
        KeyError,
    ):
        return []

    rows = root.findall(".//main:sheetData/main:row", NS)
    if not rows:
        return []

    headers_by_index: dict[int, str] = {}
    for cell in rows[0].findall("main:c", NS):
        col = column_name(cell.attrib.get("r", ""))
        if not col:
            continue
        header = normalize_text(cell_value(cell, shared))
        if header:
            headers_by_index[column_index(col)] = header

    records: list[dict[str, str]] = []
    for row in rows[1:]:
        record: dict[str, str] = {"__file__": book_path.name, "__sheet__": sheet_name}
        for cell in row.findall("main:c", NS):
            col = column_name(cell.attrib.get("r", ""))
            if not col:
                continue
            header = headers_by_index.get(column_index(col))
            if not header:
                continue
            record[header] = normalize_text(cell_value(cell, shared))

        if any(value for key, value in record.items() if not key.startswith("__")):
            records.append(record)

    return records


def load_records(book_paths: list[Path]) -> list[dict[str, str]]:
    records: list[dict[str, str]] = []
    for path in book_paths:
        records.extend(parse_first_sheet(path))
    return records


def format_phone(value: str) -> str:
    digits = normalize_digits(value)
    if len(digits) == 11 and digits.startswith("7"):
        return f"+7 ({digits[1:4]}) {digits[4:7]}-{digits[7:9]}-{digits[9:11]}"
    return normalize_text(value)


def format_birth_date(value: str) -> str:
    cleaned = normalize_text(value).replace(" ", "")
    digits = normalize_digits(cleaned)
    if cleaned.count(".") == 2 and digits:
        return cleaned
    if digits.isdigit() and len(digits) == 5:
        try:
            base = datetime(1899, 12, 30)
            return (base + timedelta(days=int(digits))).strftime("%d.%m.%Y")
        except OverflowError:
            return cleaned
    return cleaned


def field_value(record: dict[str, str], aliases: tuple[str, ...]) -> str:
    for alias in aliases:
        value = normalize_text(record.get(alias, ""))
        if value:
            return value
    return ""


def candidate_numbers(record: dict[str, str]) -> list[str]:
    values: list[str] = []
    seen: set[str] = set()
    for key, value in record.items():
        if key.startswith("__"):
            continue
        digits = normalize_digits(value)
        if len(digits) < 10 or digits in seen:
            continue
        seen.add(digits)
        values.append(digits)
    return values


def search_records(records: list[dict[str, str]], query: str) -> list[dict[str, str]]:
    digits = normalize_digits(query)
    if len(digits) == 10:
        variants = {digits, "7" + digits, "8" + digits}
    elif len(digits) == 11:
        tail = digits[1:] if digits[0] in {"7", "8"} else digits
        variants = {digits, tail}
    else:
        return []

    exact: list[dict[str, str]] = []
    for record in records:
        numbers = candidate_numbers(record)
        if not numbers:
            continue
        if any(number in variants or number[-10:] in variants for number in numbers if len(number) >= 10):
            exact.append(record)
    return exact


def print_record(record: dict[str, str]) -> None:
    name = field_value(record, PRIMARY_FIELDS["name"])
    phone_source = field_value(record, PRIMARY_FIELDS["phone"])
    address = field_value(record, PRIMARY_FIELDS["address"])
    birth = field_value(record, PRIMARY_FIELDS["birth"])

    line("По телефону найдено:")
    line()
    line(f"ФИО: {name or 'не найдено'}")
    line(f"Номер: {format_phone(phone_source) if phone_source else 'не найдено'}")
    line(f"Местожительство: {address or 'не найдено'}")
    if birth:
        line(f"Дата рождения: {format_birth_date(birth)}")


def print_many(records: list[dict[str, str]]) -> None:
    line(f"Найдено совпадений: {len(records)}")
    for index, record in enumerate(records[:10], start=1):
        name = field_value(record, PRIMARY_FIELDS["name"]) or "не найдено"
        phone = field_value(record, PRIMARY_FIELDS["phone"])
        address = field_value(record, PRIMARY_FIELDS["address"]) or "не найдено"
        line()
        line(f"[{index}] {name}")
        line(f"Номер: {format_phone(phone) if phone else 'не найдено'}")
        line(f"Местожительство: {address}")


def print_help() -> None:
    line("Введи номер телефона и нажми Enter.")
    line("Команды: reload, help, exit")


def show_welcome_screen() -> bool:
    line(f"{RED}{BANNER}{RESET}")
    line(f"{RED}Вас приветствует сообщество F{RESET}")
    line()
    try:
        input("Нажмите Enter, чтобы продолжить...")
    except (EOFError, KeyboardInterrupt):
        line()
        line("Выход.")
        return False
    return True


def repl() -> int:
    books = list_workbooks()
    records = load_records(books)

    if not show_welcome_screen():
        return 0

    line(f"{RED}{BANNER}{RESET}")
    line()

    while True:
        try:
            raw = input(PHONE_PROMPT).strip().lstrip("\ufeff")
        except (EOFError, KeyboardInterrupt):
            line()
            line("Выход.")
            return 0

        if not raw:
            continue

        command = raw.lower()
        if command in {"exit", "quit", "q"}:
            line("Выход.")
            return 0
        if command == "help":
            print_help()
            continue
        if command == "reload":
            books = list_workbooks()
            records = load_records(books)
            line(f"Обновлено. Файлов: {len(books)}. Записей: {len(records)}")
            continue

        digits = normalize_digits(raw)
        if len(digits) not in {10, 11}:
            line("Введите номер телефона целиком.")
            continue

        matches = search_records(records, digits)
        if not matches:
            line("По телефону ничего не найдено.")
            continue

        if len(matches) == 1:
            print_record(matches[0])
            continue

        print_many(matches)


def main() -> int:
    configure_output()
    return repl()


if __name__ == "__main__":
    raise SystemExit(main())
