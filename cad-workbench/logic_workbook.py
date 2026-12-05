"""Excel view of the platform cause/effect matrix and validated round trips."""
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from xml.etree.ElementTree import ParseError

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException

from platform_logic import LIMIT, csv_bytes, read_csv

MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
MATRIX, NOTES, GUIDE = '因果矩阵', '符号与说明', '填写示例'
FIRST_ROW = 11
FIRST_COL = 8
MAX_ROWS, MAX_COLS = 2010, 1007
HEADERS = ('输入位号', '输入中文说明', '输入原文', '关断级别', '图号', '信号所属平台')
OUTPUT_HEADERS = ('输出位号', '输出中文说明', '输出原文', '关断级别', '图号', '信号所属平台')
SCHEMA = 'P&ID 因果矩阵 1'
DIVIDER = '｜'
NAVY, PALE, LINE = '233B50', 'E9F0F4', 'D7E1E6'
FONT = 'Microsoft YaHei'


@lru_cache(maxsize=16)
def styles(bold,fill,center,title,grid):
    font = Font(name=FONT, size=14 if title else 10, bold=bold, color=NAVY)
    alignment = Alignment(horizontal='center' if center else 'left', vertical='center', wrap_text=True)
    rule = Side(style='thin', color=LINE)
    return font, alignment, PatternFill('solid',fgColor=fill) if fill else None, Border(right=rule,bottom=rule) if grid else None


def put(sheet, row, col, value='', *, bold=False, fill=None, center=False, title=False, grid=False):
    cell = sheet.cell(row, col, value)
    if isinstance(value,str):
        cell.data_type = 's'
        cell.number_format = '@'
    font, alignment, paint, border = styles(bold,fill,center,title,grid)
    cell.font = font
    cell.alignment = alignment
    if paint:
        cell.fill = paint
    if border:
        cell.border = border
    return cell


def sheet_title(sheet, title):
    sheet.sheet_view.showGridLines = False
    sheet.column_dimensions['A'].width = 2
    sheet.row_dimensions[2].height = 24
    put(sheet, 2, 2, title, bold=True, title=True)


def column_fields(item):
    fields = [item[key] for key in ('tag','name','original','level','drawing')]
    return fields + [item['signalPlatform'] if item['signalPlatform'] != item['platform'] else '']


def normalized_mark(mark):
    # The old Excel files use a Wingdings lowercase l for the filled circle.
    return '●' if mark in ('l', '●') else mark


def download(platform, system, raw=None, *, blank=False):
    empty = dict(causes=[], effects=[], actions=[], notes=[])
    existing = read_csv(raw, platform, system) if raw is not None else empty
    doc = empty if blank else existing
    if len(doc['causes']) > MAX_ROWS - FIRST_ROW + 1 or len(doc['effects']) > MAX_COLS - FIRST_COL + 1:
        raise ValueError('当前矩阵超出 Excel 模板可编辑范围')
    book = Workbook()
    matrix = book.active
    matrix.title = MATRIX
    symbol_sheet = book.create_sheet(NOTES)
    guide = book.create_sheet(GUIDE)
    sheet_title(matrix, '因果逻辑矩阵')
    matrix.sheet_view.showGridLines = True
    matrix.freeze_panes = 'H11'
    matrix.sheet_view.zoomScale = 90
    versions = list(dict.fromkeys(item['revision'] for item in doc['causes'] + doc['effects'] if item['revision']))
    for col, label, value in ((2,'平台',platform),(5,'系统',system),(7,'修订',' / '.join(versions))):
        put(matrix, 3, col, label, bold=True)
        put(matrix, 3, col+1, value)
    if any(len(version)>14 for version in versions):
        matrix.row_dimensions[3].height = 32
    put(matrix, 4, 1, SCHEMA)
    matrix.row_dimensions[4].hidden = True
    matrix.merge_cells('B6:F6')
    put(matrix, 6, 2, '左侧填写每项输入，右上方填写每项输出。\n有动作的交叉格填符号，空白表示无关联。')
    for col, width in enumerate((17, 28, 21, 11, 14, 14), 2):
        matrix.column_dimensions[get_column_letter(col)].width = width
    for row, label in enumerate(OUTPUT_HEADERS, 5):
        put(matrix, row, 7, label, bold=True, fill=PALE, grid=True)
        matrix.row_dimensions[row].height = (22, 53, 46, 19, 19, 21)[row-5]
    # Optional source fields can be expanded without losing the data on export.
    matrix.column_dimensions['D'].hidden = True
    matrix.row_dimensions[7].hidden = True
    for col, name in enumerate(HEADERS, 2):
        put(matrix, 10, col, name, bold=True, fill=PALE, center=True, grid=True)
    for row, item in enumerate(doc['causes'], FIRST_ROW):
        for col, val in enumerate(column_fields(item), 2):
            put(matrix, row, col, val, grid=True)
        matrix.row_dimensions[row].height = 34 if len(item['name']) > 23 else 22
    last_col = max(len(doc['effects']) + FIRST_COL - 1, FIRST_COL + 7)
    last_row = max(len(doc['causes']) + FIRST_ROW - 1, FIRST_ROW + 17)
    for col in range(FIRST_COL, last_col+1):
        matrix.column_dimensions[get_column_letter(col)].width = 18
        index = col - FIRST_COL
        fields = column_fields(doc['effects'][index]) if index < len(doc['effects']) else [''] * 6
        for row, val in enumerate(fields, 5):
            put(matrix, row, col, val, fill=PALE, grid=True, center=row in (5, 8, 10))
    if not doc['causes']:
        for row in range(FIRST_ROW,last_row+1):
            matrix.row_dimensions[row].height = 22
            for col in range(2,last_col+1):
                put(matrix,row,col,grid=True,center=col>=FIRST_COL)
    meanings = defaultdict(dict)
    for action in existing['actions']:
        meanings[normalized_mark(action['mark'])][action['meaning']] = None
    definitions = {mark:next(iter(values)) for mark,values in meanings.items()}
    if not definitions:
        definitions['●'] = '执行动作'
    causes = {item['id']: row for row, item in enumerate(doc['causes'], FIRST_ROW)}
    effects = {item['id']: col for col, item in enumerate(doc['effects'], FIRST_COL)}
    for action in doc['actions']:
        mark = normalized_mark(action['mark'])
        value = mark if definitions[mark] == action['meaning'] else mark+DIVIDER+action['meaning']
        put(matrix, causes[action['cause']], effects[action['effect']], value, center=True, bold=True, grid=True)
    matrix.conditional_formatting.add(f'H11:{get_column_letter(last_col)}{last_row}',
        FormulaRule(formula=['LEN(H11)>0'], fill=PatternFill('solid', fgColor='DCEBF0')))
    book.defined_names.add(DefinedName('ActionSymbols',attr_text=f"'{NOTES}'!$B$6:$B${max(30,len(definitions)+10)}"))
    select_mark = DataValidation(type='list',formula1='ActionSymbols',allow_blank=True,showErrorMessage=False)
    matrix.add_data_validation(select_mark)
    select_mark.add(f'H11:{get_column_letter(last_col)}{last_row}')
    sheet_title(symbol_sheet, '符号与说明')
    for col, width in {'B':16, 'C':45, 'D':54, 'E':54}.items():
        symbol_sheet.column_dimensions[col].width = width
    for col, val in enumerate(('动作符号', '符号中文含义', '说明（中文）', '说明原文'), 2):
        put(symbol_sheet, 5, col, val, bold=True, fill=PALE, grid=True)
    for row, (mark, meaning) in enumerate(definitions.items(), 6):
        put(symbol_sheet, row, 2, mark, center=True, grid=True)
        put(symbol_sheet, row, 3, meaning, grid=True)
        symbol_sheet.row_dimensions[row].height = 22
    for row, note in enumerate(doc['notes'], 6):
        put(symbol_sheet, row, 4, note['text'], grid=True)
        put(symbol_sheet, row, 5, note['original'], grid=True)
        symbol_sheet.row_dimensions[row].height = min(135, 17*max(
            1+(len(note['text'])//32), 1+(len(note['original'])//62)))
    sheet_title(guide, '填写示例')
    for col, width in {'B':18,'C':32,'D':24,'E':24}.items():
        guide.column_dimensions[col].width = width
    for col, val in enumerate(('输入位号', '输入中文说明', '输出一', '输出二'), 2):
        put(guide, 5, col, val, bold=True, fill=PALE, grid=True, center=True)
    for row, values in enumerate((('示例输入 A','示例条件 A','●',''),('示例输入 B','示例条件 B','','●')), 6):
        for col, val in enumerate(values, 2):
            put(guide, row, col, val, grid=True, center=col>=4)
    for row, text in enumerate((
        '在「因果矩阵」左侧填写输入，右上方每列填写一个输出。',
        '输入、输出均须填写中文说明。原表无位号的可以留空。',
        '在交叉格填写动作符号。空白表示没有关联。',
        '可向下增加输入行，向右增加输出列。保留模板的表头位置。',
        '其他符号及其含义在「符号与说明」登记。录入数据时请核对项目原表。',
        '同一符号如有个别例外，可在交叉格填「符号｜个别含义」。',
        '「因果矩阵」的输入原文列和输出原文行默认折叠，展开可补填。',
    ), 10):
        guide.merge_cells(start_row=row, start_column=2, end_row=row, end_column=5)
        put(guide, row, 2, text)
        guide.row_dimensions[row].height = 26
    out = BytesIO()
    book.save(out)
    book.close()
    return out.getvalue()


def cell_text(cell, sheet, row, col):
    if cell.data_type in ('f','e'):
        raise ValueError(f'{sheet}!{get_column_letter(col)}{row} 请填写文字或符号')
    val = cell.value
    if val is None:
        return ''
    if isinstance(val, bool) or not isinstance(val, (str, int, float)):
        raise ValueError(f'{sheet}!{get_column_letter(col)}{row} 请使用文本格式')
    if isinstance(val,float) and val.is_integer():
        val = int(val)
    return str(val).strip()


def unpack_matrix(book, platform, system, name):
    if not {MATRIX, NOTES}.issubset(book.sheetnames):
        raise ValueError('找不到「因果矩阵」或「符号与说明」工作表，请使用本系统的 Excel 模板')
    matrix, notes = book[MATRIX], book[NOTES]
    for sheet in (matrix,notes):
        if not sheet.max_row or not sheet.max_column or sheet.max_row > MAX_ROWS or sheet.max_column > MAX_COLS:
            raise ValueError(f'「{sheet.title}」超出模板允许的行列范围')
    def rows(sheet, start, stop=None, width=None):
        for row, cells in enumerate(sheet.iter_rows(min_row=start,max_row=stop,max_col=width),start):
            yield row,[cell_text(cell,sheet.title,row,col) for col,cell in enumerate(cells,1)]
    header = dict(rows(matrix,3,10))
    if header[4][0] != SCHEMA or tuple(header[10][1:7]) != HEADERS or tuple(header[r][6] for r in range(5,11)) != OUTPUT_HEADERS:
        raise ValueError('矩阵表头已变动，请保留 Excel 模板的表头')
    if (header[3][2],header[3][5]) != (platform,system):
        raise ValueError(f'文件属于 {header[3][2]} / {header[3][5]}，请在页面选择相同的平台和系统')
    prefix = [platform,system,name,header[3][7]]
    records = []
    def record(kind, cause='', effect='', values=('',)*6, coordinate='', mark=''):
        tag, text, original, level, drawing, signal_platform = values
        records.append([*prefix,kind,cause,effect,tag,text,original,level,drawing,coordinate,mark,signal_platform])
    meanings = {}
    for row, cells in rows(notes,6,width=5):
        mark, meaning, text, original = cells[1:5]
        if mark:
            if mark in meanings or DIVIDER in mark:
                raise ValueError(f'{NOTES}!B{row} 动作符号重复或包含分隔符')
            meanings[mark]=meaning
        elif meaning:
            raise ValueError(f'{NOTES}!B{row} 请填写动作符号')
        if original and not text:
            raise ValueError(f'{NOTES}!D{row} 请填写中文说明')
        if text:
            record('说明',values=('',text,original,'','',''),coordinate=f'{NOTES}!D{row}')
    outputs = {}
    for col in range(FIRST_COL,matrix.max_column+1):
        fields = [header[r][col-1] for r in range(5,11)]
        if not any(fields):
            continue
        letter = get_column_letter(col)
        if not fields[1]:
            raise ValueError(f'{MATRIX}!{letter}6 请填写输出中文说明')
        outputs[col]=letter
        record('输出',effect=letter,values=fields,coordinate=f'{MATRIX}!{letter}5:{letter}10')
    for row, cells in rows(matrix,FIRST_ROW):
        fields = cells[1:7]
        marks = [(col,entry) for col,entry in enumerate(cells[7:],8) if entry]
        if not any(fields) and not marks:
            continue
        if not fields[1]:
            raise ValueError(f'{MATRIX}!C{row} 请填写输入中文说明')
        record('输入',cause=str(row),values=fields,coordinate=f'{MATRIX}!B{row}:G{row}')
        for col, value in marks:
            coordinate = f'{MATRIX}!{get_column_letter(col)}{row}'
            if col not in outputs:
                raise ValueError(f'{coordinate} 对应的输出列还未填写')
            mark, divider, meaning = value.partition(DIVIDER)
            if mark not in meanings:
                raise ValueError(f'{coordinate} 的符号「{mark}」未在「符号与说明」登记')
            record('关系',cause=str(row),effect=outputs[col],values=('',meaning if divider else meanings[mark],'','','',''),
                   coordinate=coordinate,mark=mark)
    return csv_bytes(records)


def upload(raw, platform, system):
    if len(raw) > LIMIT:
        raise ValueError('文件须在 24 MB 以内')
    name = f'因果矩阵-{sha256(raw).hexdigest()[:16]}.xlsx'
    try:
        with ZipFile(BytesIO(raw)) as zip_file:
            if sum(entry.file_size for entry in zip_file.infolist()) > 120*1024*1024:
                raise ValueError('Excel 文件解压后过大')
        book = load_workbook(BytesIO(raw),read_only=True,keep_links=False)
        try:
            csv = unpack_matrix(book,platform,system,name)
        finally:
            book.close()
    except (BadZipFile, InvalidFileException, KeyError, IndexError, OSError, ParseError) as exc:
        raise ValueError('无法读取 Excel 工作簿，请使用本系统下载的 .xlsx 模板') from exc
    return name,csv
