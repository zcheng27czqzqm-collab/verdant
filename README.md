# Verdant · 私人成长与管理中枢

一个运行在本机的轻量个人管理系统：阅读、观点、运动、技能四个板块，暗夜深林配色。
后端是 Flask，前端是原生 HTML / CSS / JS，不依赖任何网络资源，断网也能用。

<img width="1395" height="755" alt="今日概览" src="https://github.com/user-attachments/assets/14e8024c-36ac-43b2-a5a9-af82ab64d330" />

<img width="1395" height="755" alt="阅读概览" src="https://github.com/user-attachments/assets/73bfa07e-c902-481c-bc34-142e8d2ff147" />


## 启动

需要 Python 3.9 及以上。

```bash
cd verdant
python -m venv .venv
# Windows:  .venv\Scripts\activate
# macOS / Linux:  source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

启动后会自动在浏览器打开 http://127.0.0.1:5718 。关闭终端窗口（或按 Ctrl+C）即退出。
重复启动时如果发现已经在运行，只会打开浏览器，不会重复开服务。

## 目录结构

```
verdant/
├── app.py              后端：路由、字段校验、JSON 读写、备份与数据迁移
├── requirements.txt
├── templates/
│   └── index.html      页面骨架
├── static/
│   ├── style.css       暗夜深林样式
│   └── app.js          前端交互与渲染
└── data/               运行后自动生成（开发模式）
    ├── verdant.json        全部数据
    ├── verdant.json.bak    上一次保存前的版本
    └── backups/            每日快照，保留最近 14 天
```

## 数据与代码分离

- 开发模式（`python app.py`）：数据在 `verdant/data/`。
- 打包成 exe / app 后：数据在用户目录 `~/VerdantData/`（Windows 为 `C:\Users\你的用户名\VerdantData`）。
- 任何时候都可以用环境变量指定位置，例如 `VERDANT_DATA_DIR=D:\Sync\Verdant`（放进网盘同步目录即可多机共用，但不要两台电脑同时运行）。
- 页面左下角会显示当前数据文件的完整路径。

升级代码时只替换 `app.py`、`templates/`、`static/`，数据目录不要动。
数据文件带有 `version` 字段，以后改动数据结构时在 `Store._migrate()` 里写迁移逻辑，旧数据会在读取时自动升级。
写入采用"先写临时文件再原子替换"，断电或崩溃不会写出半个文件；主文件万一损坏，启动时会自动从 `.bak` 或每日快照恢复，并保留损坏副本。

## 打包成独立软件（PyInstaller）

```bash
pip install pyinstaller

# Windows（注意分隔符是分号）
pyinstaller --noconfirm --onefile --name Verdant --add-data "templates;templates" --add-data "static;static" app.py

# macOS / Linux（分隔符是冒号）
pyinstaller --noconfirm --onefile --name Verdant --add-data "templates:templates" --add-data "static:static" app.py
```

生成的程序在 `dist/` 里。双击后会出现一个小的控制台窗口并自动打开浏览器，关掉窗口即退出。
（如果加 `--windowed` 隐藏控制台，就需要到任务管理器里结束进程，所以暂时建议保留窗口。）

## 可选环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `VERDANT_DATA_DIR` | 数据目录 | 见上文 |
| `VERDANT_PORT` | 端口 | 5718 |
| `VERDANT_NO_BROWSER` | 设为 `1` 时不自动打开浏览器 | 未设置 |

## 各板块用法速记

- **阅读**：加书时只填书名和核心概念标签（`#认知心理学 #行为经济学`，空格或逗号分隔）。点任意标签即可筛出相关书籍。「正在读」的卡片可以记录每次阅读、思考、写笔记的总时长，按日期累加；「今日」页有 +15 / +30 / +60 的快捷按钮。
- **观点**：每条都带日期。选「延伸自」会挂到原观点下面形成枝条；选「连接至」可以同时连向其他观点、书或概念标签。任一观点卡片上点「延伸这条」可快速续写。`Ctrl / ⌘ + Enter` 直接记下。
- **运动**：日期、项目（跑步、力量、游泳……，填过的会自动补全）、开始时间、时长、平均心率、主观强度 1–10、备注，填了项目或任一项数据即可保存。下方按时间倒序列出，并画出最近 20 次的强度与心率走势。
- **技能**：「正在学」的卡片可以按日期记录进展，形成时间轴；掌握后轨迹会完整保留。
