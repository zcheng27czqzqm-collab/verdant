"""
Verdant — 私人成长与管理中枢（本地后端）

运行：python app.py
数据：开发时保存在 ./data/verdant.json；打包成 exe/app 后保存在 ~/VerdantData/verdant.json
      也可以用环境变量 VERDANT_DATA_DIR 指定任意目录。
代码与数据完全分离：升级代码时只替换程序文件，数据目录永远不动。
"""
import copy
import json
import os
import shutil
import socket
import sys
import threading
import uuid
import webbrowser
from datetime import date, datetime

from flask import Flask, abort, jsonify, render_template, request
from werkzeug.exceptions import HTTPException

SCHEMA_VERSION = 2
COLLECTIONS = ("books", "ideas", "workouts", "skills")
BOOK_STATUS = ("backlog", "reading", "done")
SKILL_STATUS = ("planned", "learning", "mastered")
IDEA_RELATIONS = ("independent", "extends", "connects")
WORKOUT_FIELDS = ("id", "created", "date", "start", "sport", "duration", "hr", "effort", "note")
LEGACY_WORKOUT_KEYS = ("rides",)  # 第一版里运动板块用过的旧名字
BACKUP_KEEP_DAYS = 14


# ---------------------------------------------------------------- 路径 ----
def is_frozen():
    return getattr(sys, "frozen", False)


def resource_dir():
    """代码与静态资源所在目录（兼容 PyInstaller 打包）。"""
    if is_frozen():
        return getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


def data_dir():
    """数据目录：永远独立于代码。"""
    custom = os.environ.get("VERDANT_DATA_DIR")
    if custom:
        return os.path.abspath(os.path.expanduser(custom))
    if is_frozen():
        return os.path.join(os.path.expanduser("~"), "VerdantData")
    return os.path.join(resource_dir(), "data")


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def today_iso():
    return date.today().isoformat()


def new_id():
    return uuid.uuid4().hex[:12]


# ---------------------------------------------------------------- 存储 ----
class Store:
    """单文件 JSON 存储：原子写入 + 上一版本 .bak + 每日快照（保留 14 天）。"""

    def __init__(self, folder):
        self.folder = folder
        self.path = os.path.join(folder, "verdant.json")
        self.backup_dir = os.path.join(folder, "backups")
        self.lock = threading.RLock()
        os.makedirs(self.backup_dir, exist_ok=True)
        self.data = self._load()

    @staticmethod
    def _empty():
        data = {"version": SCHEMA_VERSION}
        data.update({c: [] for c in COLLECTIONS})
        return data

    @staticmethod
    def _read(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)

    def _snapshots(self):
        try:
            names = sorted((n for n in os.listdir(self.backup_dir) if n.endswith(".json")), reverse=True)
        except OSError:
            return []
        return [os.path.join(self.backup_dir, n) for n in names]

    def _load(self):
        if not os.path.exists(self.path):
            data = self._empty()
            self._write(data)
            return data
        try:
            return self._migrate(self._read(self.path))
        except (OSError, ValueError):
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            shutil.copy2(self.path, f"{self.path}.corrupt-{stamp}")
            for candidate in [self.path + ".bak"] + self._snapshots():
                try:
                    data = self._migrate(self._read(candidate))
                except (OSError, ValueError):
                    continue
                self._write(data, keep_previous=False)
                print(f"[Verdant] 主数据文件无法解析，已从 {candidate} 恢复。损坏的文件已另存。")
                return data
            print("[Verdant] 数据文件损坏且没有可用备份。损坏的文件已另存，已新建空数据。")
            data = self._empty()
            self._write(data, keep_previous=False)
            return data

    @staticmethod
    def _migrate(raw):
        """数据结构升级入口：以后改字段时在这里按 version 逐步迁移，旧数据永远可读。"""
        if not isinstance(raw, dict):
            raise ValueError("数据根节点不是对象")
        if raw.get("version", 1) < 2:
            # v1 → v2：运动板块改名并换了字段。旧数据搬过来，只保留现在还在用的字段。
            # 如果你从没运行过第一版，这个 if 块可以整段删掉。
            for legacy in LEGACY_WORKOUT_KEYS:
                if isinstance(raw.get(legacy), list) and not raw.get("workouts"):
                    raw["workouts"] = raw[legacy]
                raw.pop(legacy, None)
            raw["workouts"] = [{k: v for k, v in w.items() if k in WORKOUT_FIELDS}
                               for w in raw.get("workouts") or [] if isinstance(w, dict)]
        for c in COLLECTIONS:
            if not isinstance(raw.get(c), list):
                raw[c] = []
        for b in raw["books"]:
            b.setdefault("sessions", [])
            b.setdefault("tags", [])
            b.setdefault("status", "backlog")
        for s in raw["skills"]:
            s.setdefault("logs", [])
            s.setdefault("status", "planned")
        for i in raw["ideas"]:
            i.setdefault("links", [])
            i.setdefault("relation", "independent")
        raw["version"] = SCHEMA_VERSION
        return raw

    def _write(self, data, keep_previous=True):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        if keep_previous and os.path.exists(self.path):
            shutil.copy2(self.path, self.path + ".bak")
        os.replace(tmp, self.path)
        shutil.copy2(self.path, os.path.join(self.backup_dir, today_iso() + ".json"))
        for old in self._snapshots()[BACKUP_KEEP_DAYS:]:
            try:
                os.remove(old)
            except OSError:
                pass

    def save(self):
        self._write(self.data)

    def locate(self, col, item_id):
        for idx, item in enumerate(self.data[col]):
            if item.get("id") == item_id:
                return idx, item
        abort(404, description="找不到这条记录，可能已被删除")


# ------------------------------------------------------------- 字段清洗 ----
def text(value, limit=5000):
    return str(value or "").strip()[:limit]


def num(value):
    if value is None or value == "":
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        abort(400, description=f"“{value}”不是有效的数字")
    return int(n) if n.is_integer() else round(n, 1)


def valid_date(value):
    v = text(value, 10) or today_iso()
    try:
        date.fromisoformat(v)
    except ValueError:
        abort(400, description="日期格式应为 YYYY-MM-DD")
    return v


def clean_tags(value):
    if isinstance(value, str):
        value = value.replace("，", " ").replace(",", " ").split()
    out = []
    for t in value or []:
        t = str(t).strip().lstrip("#＃").strip()[:40]
        if t and t not in out:
            out.append(t)
    return out


def pick(value, options, default):
    return value if value in options else default


def build_book(p, old=None):
    has = lambda k: old is None or k in p  # noqa: E731
    b = old or {"id": new_id(), "created": now_iso(), "status": "backlog", "sessions": []}
    if has("title"):
        b["title"] = text(p.get("title"), 200)
        if not b["title"]:
            abort(400, description="请填写书名")
    if has("author"):
        b["author"] = text(p.get("author"), 120)
    if has("tags"):
        b["tags"] = clean_tags(p.get("tags"))
    if has("status"):
        status = pick(p.get("status"), BOOK_STATUS, b.get("status", "backlog"))
        if status == "reading":
            b.setdefault("started", today_iso())
        if status == "done":
            b["finished"] = today_iso()
        else:
            b.pop("finished", None)
        b["status"] = status
    return b


def build_idea(p, old=None):
    has = lambda k: old is None or k in p  # noqa: E731
    i = old or {"id": new_id(), "created": now_iso()}
    if has("text"):
        i["text"] = text(p.get("text"), 5000)
        if not i["text"]:
            abort(400, description="观点内容不能为空")
    if has("date"):
        i["date"] = valid_date(p.get("date"))
    if has("relation") or "parent" in p or "links" in p:
        rel = pick(p.get("relation", i.get("relation")), IDEA_RELATIONS, "independent")
        if rel == "extends":
            parent = p.get("parent", i.get("parent"))
            exists = any(x.get("id") == parent for x in store.data["ideas"])
            if not parent or parent == i["id"] or not exists:
                abort(400, description="请选择它延伸自哪一条观点")
            i["parent"], i["links"] = parent, []
        elif rel == "connects":
            links = []
            for ref in p.get("links", i.get("links")) or []:
                if isinstance(ref, str) and ":" in ref and ref not in links:
                    links.append(ref[:200])
            if not links:
                abort(400, description="请至少选择一个要连接的观点、书或概念")
            i["links"] = links
            i.pop("parent", None)
        else:
            i["links"] = []
            i.pop("parent", None)
        i["relation"] = rel
    return i


def build_workout(p, old=None):
    has = lambda k: old is None or k in p  # noqa: E731
    w = old or {"id": new_id(), "created": now_iso()}
    if has("date"):
        w["date"] = valid_date(p.get("date"))
    if has("start"):
        w["start"] = text(p.get("start"), 5)
    if has("sport"):
        w["sport"] = text(p.get("sport"), 40)
    for key in ("duration", "hr", "effort"):
        if has(key):
            w[key] = num(p.get(key))
    if w.get("effort") is not None and not 1 <= w["effort"] <= 10:
        abort(400, description="主观强度请填 1 到 10 之间的数字")
    if has("note"):
        w["note"] = text(p.get("note"), 300)
    if not w.get("sport") and all(w.get(k) is None for k in ("duration", "hr", "effort")):
        abort(400, description="请至少填写运动项目，或一项数据（时长、心率或强度）")
    return w


def build_skill(p, old=None):
    has = lambda k: old is None or k in p  # noqa: E731
    s = old or {"id": new_id(), "created": now_iso(), "status": "planned", "logs": []}
    if has("name"):
        s["name"] = text(p.get("name"), 120)
        if not s["name"]:
            abort(400, description="请填写技能名称")
    if has("note"):
        s["note"] = text(p.get("note"), 500)
    if has("status"):
        status = pick(p.get("status"), SKILL_STATUS, s.get("status", "planned"))
        if status == "learning":
            s.setdefault("started", today_iso())
        if status == "mastered":
            s["mastered"] = today_iso()
        else:
            s.pop("mastered", None)
        s["status"] = status
    return s


def build_session(p):
    minutes = num(p.get("minutes"))
    if not minutes or minutes <= 0 or minutes > 1440:
        abort(400, description="请填写 1 到 1440 之间的分钟数")
    return {"id": new_id(), "created": now_iso(), "date": valid_date(p.get("date")),
            "minutes": minutes, "note": text(p.get("note"), 500)}


def build_log(p):
    t = text(p.get("text"), 2000)
    if not t:
        abort(400, description="请写下这次的进展")
    return {"id": new_id(), "created": now_iso(), "date": valid_date(p.get("date")), "text": t}


BUILDERS = {"books": build_book, "ideas": build_idea, "workouts": build_workout, "skills": build_skill}
SUBLISTS = {("books", "sessions"): build_session, ("skills", "logs"): build_log}


# ---------------------------------------------------------------- 路由 ----
RES = resource_dir()
app = Flask(__name__, template_folder=os.path.join(RES, "templates"),
            static_folder=os.path.join(RES, "static"))
app.json.ensure_ascii = False
store = Store(data_dir())


def payload():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        abort(400, description="请求内容应为 JSON 对象")
    return body


def check(col):
    if col not in COLLECTIONS:
        abort(404, description="不存在的板块")


@app.errorhandler(HTTPException)
def http_error(e):
    return jsonify(error=e.description), e.code


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/data")
def all_data():
    with store.lock:
        body = {c: store.data[c] for c in COLLECTIONS}
    body["dataPath"] = store.path
    return jsonify(body)


@app.post("/api/<col>")
def create_item(col):
    check(col)
    with store.lock:
        item = BUILDERS[col](payload())
        store.data[col].append(item)
        store.save()
    return jsonify(item), 201


@app.put("/api/<col>/<item_id>")
def update_item(col, item_id):
    check(col)
    with store.lock:
        idx, old = store.locate(col, item_id)
        item = BUILDERS[col](payload(), copy.deepcopy(old))
        store.data[col][idx] = item
        store.save()
    return jsonify(item)


@app.delete("/api/<col>/<item_id>")
def delete_item(col, item_id):
    check(col)
    with store.lock:
        idx, _ = store.locate(col, item_id)
        del store.data[col][idx]
        store.save()
    return jsonify(ok=True)


@app.post("/api/<col>/<item_id>/<sub>")
def add_sub(col, item_id, sub):
    builder = SUBLISTS.get((col, sub)) or abort(404, description="不存在的记录类型")
    with store.lock:
        _, parent = store.locate(col, item_id)
        entry = builder(payload())
        parent.setdefault(sub, []).append(entry)
        store.save()
    return jsonify(entry), 201


@app.delete("/api/<col>/<item_id>/<sub>/<sub_id>")
def delete_sub(col, item_id, sub, sub_id):
    if (col, sub) not in SUBLISTS:
        abort(404, description="不存在的记录类型")
    with store.lock:
        _, parent = store.locate(col, item_id)
        entries = parent.get(sub, [])
        keep = [e for e in entries if e.get("id") != sub_id]
        if len(keep) == len(entries):
            abort(404, description="找不到这条记录")
        parent[sub] = keep
        store.save()
    return jsonify(ok=True)


# ---------------------------------------------------------------- 启动 ----
def port_in_use(host, port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex((host, port)) == 0


def main():
    host = "127.0.0.1"
    port = int(os.environ.get("VERDANT_PORT", "5718"))
    url = f"http://{host}:{port}"
    open_browser = os.environ.get("VERDANT_NO_BROWSER") != "1"

    if port_in_use(host, port):
        print(f"[Verdant] 已在运行，直接打开 {url}")
        if open_browser:
            webbrowser.open(url)
        return

    print(f"[Verdant] 已启动：{url}")
    print(f"[Verdant] 数据文件：{store.path}")
    print("[Verdant] 关闭这个窗口（或按 Ctrl+C）即可退出。")
    if open_browser:
        threading.Timer(1.0, webbrowser.open, args=(url,)).start()
    app.run(host=host, port=port, debug=False, use_reloader=False)


if __name__ == "__main__":
    main()
