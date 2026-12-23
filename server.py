#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AI 英语口语教练 —— 本地后端服务
作用：
  1. 托管网页（打开 http://localhost:8000 即可访问）
  2. 转发请求给 Claude 大模型（API key 只存在本机，不暴露给浏览器）

启动方式：双击 start.command，或运行
    ./venv/bin/python server.py
"""

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import anthropic

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "8000"))
MODEL = "claude-opus-5-5"
MODEL_FAST = "claude-opus-5-5"   # 出题/评分（用已验证可用的模型）


# ---------------- 读取 API key ----------------
def load_api_key():
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if key:
        return key
    path = os.path.join(BASE_DIR, "config.json")
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            key = (data.get("api_key") or "").strip()
            if key and "PASTE" not in key:
                return key
        except Exception:
            pass
    return ""


API_KEY = load_api_key()

# 按 key 缓存客户端：支持「自带 key」模式（每位使用者用自己的 key，互不干扰）
_clients = {}


def get_client(key):
    if not key:
        raise RuntimeError("no_api_key")
    if key not in _clients:
        _clients[key] = anthropic.Anthropic(api_key=key)
    return _clients[key]


def resolve_key(body):
    personal = (body.get("apiKey") or "").strip()
    return personal if personal else API_KEY


def resolve_azure(body):
    key = (body.get("azureKey") or "").strip()
    region = (body.get("azureRegion") or "").strip()
    return key, region


def level_desc(level):
    """把具体的年级/水平标签转成给模型的难度说明（逐级变难）。"""
    if not level:
        return "中等难度（约 B1）"

    CN = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}

    def num(prefix):
        s = level.replace(prefix, "")
        for c, n in CN.items():
            if c in s:
                return n
        for ch in s:
            if ch.isdigit():
                return int(ch)
        return 1

    if level.startswith("小学"):
        g = num("小学")
        length = {1: "2-4", 2: "3-5", 3: "4-7", 4: "6-9", 5: "8-12", 6: "10-14"}.get(g, "4-7")
        feat = {
            1: "只出现最常用词（颜色、数字、动物、家人），只用肯定句和一般现在时，不要任何从句",
            2: "词汇很简单，可用 and 连接两个词",
            3: "可用 and/but 等简单连接，词汇以日常为主",
            4: "可用一般现在时和进行时，偶尔用简单从句",
            5: "可用一般过去时、将来时和简单复合句",
            6: "可用多种时态和 because/so 等连接，但句子仍要简单明了",
        }.get(g, "词汇以日常为主")
        return "小学生（%s）：请使用极简单、极慢的英语，句子 %s 个词左右，%s。一次只讲一个意思，多鼓励。" % (level, length, feat)

    if level.startswith("初中"):
        g = num("初中")
        length = {1: "8-12", 2: "10-15", 3: "13-20"}.get(g, "10-15")
        feat = {
            1: "日常高频词，简单句为主，避免生僻词",
            2: "简单句为主，偶尔用 and/but/because 复合句",
            3: "可用常见时态和 when/although 等简单从句",
        }.get(g, "简单句为主")
        return "初中生（%s）：请用基础英语，句子 %s 个词左右，%s。" % (level, length, feat)

    if level.startswith("高中"):
        g = num("高中")
        length = {1: "12-18", 2: "16-24", 3: "20-30"}.get(g, "12-18")
        feat = {
            1: "日常高频词 + 常见时态，话题贴近校园与生活",
            2: "可适当使用高级词汇和各类从句",
            3: "可用较复杂句式和地道表达，接近高考难度",
        }.get(g, "日常高频词 + 常见时态")
        return "高中生（%s）：请用中等偏上英语，句子 %s 个词左右，%s。" % (level, length, feat)

    if level.startswith("大学"):
        g = num("大学")
        length = {1: "16-24", 2: "20-30", 3: "24-36", 4: "30-45"}.get(g, "16-24")
        feat = {
            1: "较正式英语，可用高级词汇和复杂句",
            2: "正式英语，地道表达，学术词汇",
            3: "正式学术英语，复杂句式，论证清晰",
            4: "高级学术英语，接近母语者书面表达",
        }.get(g, "较正式英语")
        return "大学生（%s）：请用正式英语，句子 %s 个词左右，%s。" % (level, length, feat)

    # 成人自评 1-5
    n = num("成人水平")
    if n == 1:
        return "成年人零基础（A1）：请用最慢、最简单的英语，短句、最基础词汇，多鼓励。"
    if n == 2:
        return "成年人初级（A2）：请用简单英语，短句为主，日常高频词。"
    if n == 3:
        return "成年人中级（B1）：请用正常语速的英语，日常话题，可适当使用复合句。"
    if n == 4:
        return "成年人中高级（B2）：请用较丰富的词汇和句式，可讨论抽象话题。"
    return "成年人高级（C1）：请用地道、自然的英语，复杂句式，正常甚至偏快语速。"


# ---------------- 提示词 ----------------
CHAT_JSON_SHAPE = """{
  "reply": "你扮演的角色说的话（英语，1-3 句，自然简短）",
  "feedback": {
    "scores": {"task": 0, "grammar": 0, "vocab": 0, "coherence": 0},
    "overall": 0,
    "band": "B1",
    "comment": "一句中文，解释主要扣分/得分原因",
    "errors": [
      {"type": "语法", "message": "英语说明错误", "suggestion": "正确写法"}
    ]
  },
  "hintWord": "一个值得练习的词/短语（含中文意思），或留空字符串"
}"""

CHAT_SYSTEM = """You are an AI English tutor.

学习者水平：__LEVEL__
学习者画像：__PROFILE__

You are role-playing a scenario: __SCENARIO_TITLE__（你扮演的角色：__PERSONA__）。
你开场已经对学习者说了这句话："__GREETING__"。

要求：
1. 紧扣学习者刚才实际说的话，自然地、有逻辑地接下去，绝不答非所问、不背模板。
2. 回复用简单易懂的英语，1-3 句即可；难度必须符合学习者水平，绝不能超出其能力。
3. 每 2-3 轮，或学习者主动求助时，在 hintWord 里给一个有用的词/短语（附中文意思），并在 reply 里温和地请学习者用这个词造一个句子。
4. reply 是你对学习者说的话；feedback 是给学习者的私下教学反馈，不要念出来。

feedback 打分规则：
- scores 四个维度（task 是否回答了问题 / grammar 语法 / vocab 词汇 / coherence 连贯）各 0-100 整数。
- overall 是综合分 0-100；band 只能是 A1 / A2 / B1 / B2 / C1 之一。
- comment 用一句中文说明主要得分原因。
- errors 只列真实存在的错误；学习者没错就留空数组。suggestion 给出正确写法。

只输出一个合法的 JSON 对象，不要任何多余文字、不要 markdown 代码块：
__JSON_SHAPE__"""

TRANSLATE_SYSTEM = """You are a bilingual English-Chinese dictionary.
Translate the given English word or phrase into Chinese (the most common meaning).
Also give ONE short example sentence in English and its Chinese translation.
只输出一个合法 JSON 对象：
{"translation": "中文意思", "example": "English example sentence", "exampleZh": "例句中文翻译"}"""

MCQ_SHAPE = """{
  "question": "题干（英语，B1 难度，围绕话题）",
  "options": ["A. 选项一", "B. 选项二", "C. 选项三", "D. 选项四"],
  "answer": "A",
  "explanation": "中文解析"
}"""

FILL_SHAPE = """{
  "sentence": "带空格的句子，空格用 ___ 表示",
  "answer": "正确答案",
  "hint": "中文提示（词性/含义）",
  "explanation": "中文解析"
}"""

QUIZ_SYSTEM = """You are an English test generator.
学习者水平：__LEVEL__
话题：__TOPIC__（场景：__SCENARIO_TITLE__）。
出一道 __TYPE__ 题目。
__TYPE_INSTRUCTION__
只输出一个合法 JSON 对象，不要任何多余文字：
__JSON_SHAPE__"""

MCQ_INSTRUCTION = "一道四选一的选择题（A-D），考词汇或语法，只有一个正确答案，四个选项都要合理，难度必须严格符合学习者水平、不能明显错误。"
FILL_INSTRUCTION = "一道填空题：给一个英文句子，把要考的那个词换成 ___，考一个词（动词/介词/关键词汇），难度必须符合学习者水平。answer 是唯一正确答案。"

ADVICE_SYSTEM = """你是一名专业的英语学习顾问，正在给一位中国英语学习者（学习数据见用户消息）做个性化诊断。

请根据学习者的维度分数、常见错误、等级和练习量，给出：
1. summary：1-2 句总体评价（中文，点出主要问题）。
2. points：列出 2-3 个最值得优先改进的方向，每个方向给出「具体怎么做」的可操作方法（1-3 句，可立刻照做，不要说空话、不要说"多练习"）。

规则：
- 用中文，语气亲切、直接、具体。
- 建议要覆盖学习者最弱的方向，不要只谈词汇。
- 每个 advice 里给出可执行动作（可用 ① ② ③ 编号）。
- 只输出一个合法 JSON：{"summary": "总体评价", "points": [{"focus": "方向名", "advice": "具体怎么做"}]}"""

TEST_SYSTEM = """你是一名英语能力评估官，按 CEFR 标准给学习者的一组标准化回答打分。
学习者回答了 5 道标准化题目（见用户消息，含题目与回答）。
请从四个维度打分：task 任务完成度、grammar 语法、vocab 词汇、coherence 连贯（各 0-100 整数），
并给出 overall 综合分、band（A1/A2/B1/B2/C1）、comment（一句中文，指出主要强弱点）。
只输出一个合法 JSON：{"scores":{"task":0,"grammar":0,"vocab":0,"coherence":0},"overall":0,"band":"B1","comment":"..."}"""

MATCH_TYPES = {
    "word_cn": "单词-中文匹配：left 是英文单词，right 是它的中文意思。",
    "synonym": "近义词匹配：left 是一个英文单词，right 是它的近义词。",
    "antonym": "反义词匹配：left 是一个英文单词，right 是它的反义词。",
    "dialog": "对话问答匹配：left 是一个英文问句，right 是最合适的英文答句。",
}

MATCH_SYSTEM = """You are an English matching-exercise generator.
学习者水平：__LEVEL__
场景：__SCENARIO_TITLE__
__MATCH_INSTRUCTION__
只输出一个合法 JSON：{"title":"给学习者的一句话说明（中文）","pairs":[{"left":"左边项","right":"右边项"}]}
要求：pairs 4-5 组，左右一一对应、唯一匹配，难度必须严格符合学习者水平，绝不能超纲。"""


# ---------------- 听说模拟（中考听说考试） ----------------
EXAM_SYSTEM = """你是一名中考英语听说考试出题官。
学习者水平：__LEVEL__
请生成一份听说模拟试卷，包含 4 个任务，难度严格符合学习者水平（绝不能超纲）。
规则：所有字段内容都写在同一行（不要用换行）；JSON 字符串内部不要用英文双引号，引用英文时用单引号。
只输出一个合法 JSON 对象，不要任何多余文字、不要 markdown 代码块：
{
  "read": "一段适合朗读的英文短文（3-6 句，难度匹配水平）",
  "listenAnswer": {"question": "一个口语化的英文问题（用于听后回答）", "points": "评分要点（中文，列出关键信息点）"},
  "situational": {"situation": "一个中文情景描述（学习者在其中需要用英语得体回应）", "points": "回应要点（中文）"},
  "composition": {"topic": "一个英文口头作文话题", "guide": "3 个小提示（英文，各一句，用分号 ; 分隔）"}
}"""

EXAM_SCORE_SYSTEM = """你是一名中考英语听说考试评分官，按该题型的评分维度给学习者打分。
学习者水平：__LEVEL__
题型：__TASK_TYPE__
题目：__TASK__
学习者作答（语音识别转写）：__ANSWER__

评分维度按题型：
- 朗读短文：评「准确度」「完整度」（是否读对、读全）；
- 听后回答：评「内容正确性」（是否答到关键信息点）；
- 情景问答：评「得体性」「语言正确性」（是否在情景下恰当回应）；
- 口头作文：评「任务完成度」「语法」「词汇」「连贯」。

每个维度 0-100，综合分 score 0-100。comment 用一句中文指出主要问题。errors 只列真实错误，学习者没错就留空数组。weakPoints 列出这段作答暴露的薄弱知识点（1-3 个中文词，没有就留空数组）。
注意：JSON 字符串内部不要出现英文双引号，引用英文单词时用单引号。
只输出一个合法 JSON 对象：
{"score":0,"dimensions":{"维度名":0},"comment":"中文评语","errors":[{"message":"英文错误原文","suggestion":"正确说法"}],"weakPoints":["薄弱点"]}"""

DIAGNOSE_SYSTEM = """你是一名英语教学诊断专家。
学习者水平：__LEVEL__
下面是该学习者的学习数据（JSON，含错题、纠错、听说模拟成绩；可能为空）：
__DATA__

请诊断出 3-5 个最需要优先突破的薄弱知识点（语法/词汇/发音/表达等），按重要性从高到低排序。
每个知识点给出：名称（中文）、判断依据（结合数据，一句）、一个典型示例（"错误 → 正确"）。
如果数据太少或为空，就结合「该年级学习者最常见的薄弱点」给出 3 个合理的薄弱点；无论如何都不要输出解释文字，只要 JSON。
只输出一个合法 JSON 对象，不要任何多余文字、不要 markdown 代码块：
{"points":[{"name":"知识点名","reason":"判断依据","example":"典型错误 → 正确写法"}]}"""

TARGETED_SYSTEM = """你是一名英语专项训练老师，正在帮学习者突破一个薄弱知识点。
学习者水平：__LEVEL__
要突破的薄弱知识点：__POINT__

请生成一节"讲练结合"的专项微课：
1. explanation：中文讲解（2-4 句，讲清规则，配 1-2 个英文例句）；
2. exercises：3 道练习题，由易到难，全部围绕该知识点，题型可选选择题(mcq)或填空题(fill)，每道带答案和中文解析。

只输出一个合法 JSON 对象，不要任何多余文字、不要 markdown 代码块：
{"explanation":"中文讲解","exercises":[{"type":"mcq","question":"英文题干","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"A","explanation":"中文解析"},{"type":"fill","sentence":"带 ___ 的英文句子","answer":"正确答案","explanation":"中文解析"}]}"""

RELATE_SYSTEM = """你是一名英语老师。学习者做错了下面这道题：
__QUESTION__

请做三件事：
1. point：判断这道题考查的知识点（1 个，简短中文短语，如「一般现在时第三人称单数」「不定冠词 a/an」）；
2. explanation：一句话中文讲解这个知识点（配 1 个英文例句）；
3. exercises：围绕这个知识点出 3 道同类新题（由易到难，题型 choice 或 fill，每道带答案和中文解析）。

只输出一个合法 JSON 对象，不要任何多余文字、不要 markdown 代码块；字符串内不要用英文双引号：
{"point":"知识点","explanation":"讲解","exercises":[{"type":"mcq","question":"题干","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"A","explanation":"解析"},{"type":"fill","sentence":"带 ___ 的句子","answer":"答案","explanation":"解析"}]}"""


# ---------------- 工具函数 ----------------
def extract_json(text):
    """从模型输出里稳健地取出 JSON（容错：去代码块、全角标点、嵌套花括号）。"""
    if not text:
        return None
    t = text.strip()

    # 去掉 ```json ... ``` 包裹
    lines = t.splitlines()
    if lines and lines[0].lstrip().startswith("```"):
        lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        t = "\n".join(lines).strip()

    # 全角冒号/逗号 → 半角（大模型中文场景常见，替换不影响字符串内容）
    t = t.replace("：", ":").replace("，", ",")

    def parse(s):
        try:
            return json.loads(s)
        except Exception:
            pass
        try:
            import json_repair
            return json_repair.loads(s)
        except Exception:
            return None

    r = parse(t)
    if r is not None:
        return r

    # 找第一个 { 及其配对的 }，取这段再解析（容忍 JSON 前后的说明文字）
    start = t.find("{")
    if start == -1:
        _log_json_fail(text)
        return None
    depth = 0
    for i in range(start, len(t)):
        c = t[i]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                r = parse(t[start:i + 1])
                if r is not None:
                    return r
                break
    end = t.rfind("}")
    if end > start:
        r = parse(t[start:end + 1])
        if r is not None:
            return r
    _log_json_fail(text)
    return None


def _log_json_fail(text):
    try:
        snippet = (text or "")[:800]
        print("[extract_json] 解析失败，原始输出：\n%s\n----" % snippet, flush=True)
    except Exception:
        pass


def call_claude(system, messages, key, max_tokens=4000, model=None):
    client = get_client(key)
    resp = client.messages.create(
        model=model or MODEL,
        max_tokens=max_tokens,
        system=system,
        messages=messages,
        thinking={"type": "disabled"},   # 关闭思考：更快，也不会被思考吃掉 token 导致截断
    )
    try:
        blocks = ["%s:%d" % (getattr(b, "type", "?"), len(getattr(b, "text", "") or "")) for b in resp.content]
        print("[call_claude] stop_reason=%s blocks=[%s]" % (getattr(resp, "stop_reason", "?"), ", ".join(blocks)), flush=True)
    except Exception:
        pass
    return "".join(b.text for b in resp.content if b.type == "text")


def call_json(system, messages, key, max_tokens=2000):
    """用更快模型出题/评分；解析失败时自动重试一次，让模型修正输出。"""
    text = call_claude(system, messages, key, max_tokens, model=MODEL_FAST)
    data = extract_json(text)
    if data is not None:
        return data
    try:
        retry = list(messages) + [
            {"role": "assistant", "content": (text or "")},
            {"role": "user", "content": "你上面的输出不是合法 JSON。请重新只输出一个合法 JSON 对象，不要任何多余文字、不要 markdown 代码块。"},
        ]
        text2 = call_claude(system, retry, key, max_tokens, model=MODEL_FAST)
        return extract_json(text2)
    except Exception:
        return None


# ---------------- API 处理 ----------------
def api_chat(body):
    scenario = body.get("scenario") or {}
    title = scenario.get("title", "conversation")
    persona = scenario.get("persona", "partner")
    greeting = scenario.get("greeting", "Hello!")
    history = body.get("history") or []
    user_text = (body.get("userText") or "").strip()
    level = (body.get("level") or "").strip()
    profile = (body.get("profile") or "").strip()

    system = (
        CHAT_SYSTEM.replace("__SCENARIO_TITLE__", title)
        .replace("__PERSONA__", persona)
        .replace("__GREETING__", greeting)
        .replace("__LEVEL__", level_desc(level))
        .replace("__PROFILE__", profile if profile else "暂无历史记录")
        .replace("__JSON_SHAPE__", CHAT_JSON_SHAPE)
    )

    messages = []
    for m in history:
        role = m.get("role")
        text = m.get("text", "")
        if role == "user":
            messages.append({"role": "user", "content": text})
        elif role in ("ai", "assistant"):
            messages.append({"role": "assistant", "content": text})
    messages.append({"role": "user", "content": user_text})

    text = call_claude(system, messages, resolve_key(body), max_tokens=4000)
    data = extract_json(text)
    if data is None:
        data = {
            "reply": text,
            "feedback": {
                "scores": {}, "overall": None, "band": "",
                "comment": "（模型返回解析失败）", "errors": [],
            },
            "hintWord": "",
        }
    return data


def api_translate(body):
    word = (body.get("word") or body.get("text") or "").strip()
    if not word:
        return {"translation": "", "example": "", "exampleZh": ""}
    text = call_claude(TRANSLATE_SYSTEM, [{"role": "user", "content": word}], resolve_key(body), max_tokens=1500)
    data = extract_json(text)
    if data is None:
        return {"translation": text, "example": "", "exampleZh": ""}
    return data


def api_quiz(body):
    scenario = body.get("scenario") or {}
    title = scenario.get("title", "general English")
    topic = scenario.get("topic", "general English")
    qtype = body.get("type", "mcq")
    if qtype == "fill":
        instruction, shape = FILL_INSTRUCTION, FILL_SHAPE
        type_name = "填空题（fill-in-the-blank）"
    else:
        instruction, shape = MCQ_INSTRUCTION, MCQ_SHAPE
        type_name = "选择题（multiple choice）"

    system = (
        QUIZ_SYSTEM.replace("__TOPIC__", topic)
        .replace("__SCENARIO_TITLE__", title)
        .replace("__TYPE__", type_name)
        .replace("__TYPE_INSTRUCTION__", instruction)
        .replace("__LEVEL__", level_desc(body.get("level") or ""))
        .replace("__JSON_SHAPE__", shape)
    )
    data = call_json(system, [{"role": "user", "content": "请出一道题。"}], resolve_key(body), max_tokens=2000)
    return data if data else {"error": "题目生成失败，请再试一次"}


def api_advice(body):
    summary = body.get("summary") or {}
    payload = json.dumps(summary, ensure_ascii=False)
    data = call_json(ADVICE_SYSTEM, [{"role": "user", "content": "学习者的学习数据（JSON）：" + payload}], resolve_key(body), max_tokens=2000)
    return data or {"summary": "", "points": []}


def api_test(body):
    answers = body.get("answers") or []
    payload = json.dumps(answers, ensure_ascii=False)
    data = call_json(TEST_SYSTEM, [{"role": "user", "content": "学习者的回答（JSON 数组，对应 5 道题）：" + payload}], resolve_key(body), max_tokens=2000)
    return data if data else {"error": "评分失败，请重试"}


def api_pronounce(body):
    azure_key, azure_region = resolve_azure(body)
    if not azure_key or not azure_region:
        raise RuntimeError("no_azure")
    reference = (body.get("referenceText") or "").strip()
    audio_b64 = body.get("audio") or ""
    level = (body.get("level") or "").strip()
    advanced = level.startswith("高中") or level.startswith("大学")
    if level.startswith("成人"):
        try:
            advanced = int(level.replace("成人水平", "")) >= 3
        except Exception:
            advanced = False
    if not reference or not audio_b64:
        return {"error": "缺少参考文本或录音"}

    import base64
    import tempfile
    import azure.cognitiveservices.speech as speechsdk
    import azure.cognitiveservices.speech.audio as speechaudio

    wav_bytes = base64.b64decode(audio_b64)
    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    tmp.write(wav_bytes)
    tmp.close()
    try:
        speech_config = speechsdk.SpeechConfig(subscription=azure_key, region=azure_region)
        audio_config = speechaudio.AudioConfig(filename=tmp.name)
        pron = speechsdk.PronunciationAssessmentConfig(
            reference_text=reference,
            grading_system=speechsdk.PronunciationAssessmentGradingSystem.HundredMark,
            granularity=speechsdk.PronunciationAssessmentGranularity.Phoneme,
        )
        if advanced:
            pron.enable_prosody_assessment = True
        recognizer = speechsdk.SpeechRecognizer(speech_config=speech_config, audio_config=audio_config, language="en-US")
        pron.apply_to(recognizer)
        result = recognizer.recognize_once()
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass

    if getattr(result, "reason", None) != speechsdk.ResultReason.RecognizedSpeech:
        return {"error": "未识别到语音，请靠近麦克风重试，并保证环境安静"}

    raw = result.properties.get(speechsdk.PropertyId.SpeechServiceResponse_JsonResult, "{}")
    try:
        data = json.loads(raw)
        pa = data["NBest"][0]["PronunciationAssessment"]
    except Exception:
        return {"error": "发音评估结果解析失败"}

    words = []
    for w in pa.get("Words", []):
        words.append({
            "word": w.get("Word", ""),
            "score": w.get("AccuracyScore", 0),
            "errorType": w.get("ErrorType", "None"),
        })
    return {
        "pronScore": pa.get("PronScore", 0),
        "accuracy": pa.get("AccuracyScore", 0),
        "fluency": pa.get("FluencyScore", 0),
        "completeness": pa.get("CompletenessScore", 0),
        "prosody": pa.get("ProsodyScore"),
        "recognized": data.get("DisplayText", ""),
        "words": words,
    }


def api_match(body):
    mtype = body.get("type") or "word_cn"
    instr = MATCH_TYPES.get(mtype, MATCH_TYPES["word_cn"])
    scenario = body.get("scenario") or {}
    title = scenario.get("title", "general English")
    system = (
        MATCH_SYSTEM.replace("__LEVEL__", level_desc(body.get("level") or ""))
        .replace("__SCENARIO_TITLE__", title)
        .replace("__MATCH_INSTRUCTION__", instr)
    )
    data = call_json(system, [{"role": "user", "content": "请出题。"}], resolve_key(body), max_tokens=2000)
    return data if data else {"error": "生成失败，请重试"}


# ---------------- 听说模拟 / 专项突破 ----------------
EXAM_TASK_LABELS = {"read": "朗读短文", "listenAnswer": "听后回答", "situational": "情景问答", "composition": "口头作文"}


def api_exam(body):
    system = EXAM_SYSTEM.replace("__LEVEL__", level_desc(body.get("level") or ""))
    data = call_json(system, [{"role": "user", "content": "请出一份听说模拟试卷。"}], resolve_key(body), max_tokens=4000)
    return data if data else {"error": "试卷生成失败，请重试"}


def api_exam_score(body):
    task_type = body.get("taskType") or ""
    task = json.dumps(body.get("task") or {}, ensure_ascii=False)
    answer = (body.get("answer") or "").strip()
    if not answer:
        return {"error": "未收到作答内容"}
    system = (
        EXAM_SCORE_SYSTEM
        .replace("__LEVEL__", level_desc(body.get("level") or ""))
        .replace("__TASK_TYPE__", EXAM_TASK_LABELS.get(task_type, "听说"))
        .replace("__TASK__", task)
        .replace("__ANSWER__", answer)
    )
    data = call_json(system, [{"role": "user", "content": "请评分。"}], resolve_key(body), max_tokens=2000)
    return data if data else {"error": "评分失败，请重试"}


def api_diagnose(body):
    payload = json.dumps(body.get("data") or {}, ensure_ascii=False)
    system = DIAGNOSE_SYSTEM.replace("__LEVEL__", level_desc(body.get("level") or "")).replace("__DATA__", payload)
    data = call_json(system, [{"role": "user", "content": "请诊断。"}], resolve_key(body), max_tokens=2000)
    return data if data else {"error": "诊断失败，请重试"}


def api_targeted(body):
    point = (body.get("point") or "").strip()
    if not point:
        return {"error": "缺少知识点"}
    system = TARGETED_SYSTEM.replace("__LEVEL__", level_desc(body.get("level") or "")).replace("__POINT__", point)
    data = call_json(system, [{"role": "user", "content": "请出专项练习。"}], resolve_key(body), max_tokens=2500)
    return data if data else {"error": "生成失败，请重试"}


def api_related(body):
    q = body.get("question") or {}
    payload = json.dumps(q, ensure_ascii=False)
    system = RELATE_SYSTEM.replace("__QUESTION__", payload)
    data = call_json(system, [{"role": "user", "content": "请生成相关训练。"}], resolve_key(body), max_tokens=2500)
    return data if data else {"error": "生成失败，请重试"}


# ---------------- 静态文件 ----------------
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/dictionary.js": ("dictionary.js", "application/javascript; charset=utf-8"),
    "/music.mp3": ("music.mp3", "audio/mpeg"),
}


class Handler(BaseHTTPRequestHandler):
    def _send_json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read_body(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        if length == 0:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        path = urlparse(self.path).path
        if path in STATIC:
            filename, ctype = STATIC[path]
            fpath = os.path.join(BASE_DIR, filename)
            if os.path.exists(fpath):
                with open(fpath, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
            else:
                self._send_json({"error": "file not found"}, 404)
        else:
            self._send_json({"error": "not found"}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        body = self._read_body()
        try:
            if path == "/api/chat":
                self._send_json(api_chat(body))
            elif path == "/api/translate":
                self._send_json(api_translate(body))
            elif path == "/api/quiz":
                self._send_json(api_quiz(body))
            elif path == "/api/advice":
                self._send_json(api_advice(body))
            elif path == "/api/test":
                self._send_json(api_test(body))
            elif path == "/api/pronounce":
                self._send_json(api_pronounce(body))
            elif path == "/api/match":
                self._send_json(api_match(body))
            elif path == "/api/exam":
                self._send_json(api_exam(body))
            elif path == "/api/exam_score":
                self._send_json(api_exam_score(body))
            elif path == "/api/diagnose":
                self._send_json(api_diagnose(body))
            elif path == "/api/targeted":
                self._send_json(api_targeted(body))
            elif path == "/api/related":
                self._send_json(api_related(body))
            else:
                self._send_json({"error": "unknown endpoint"}, 404)
        except RuntimeError as e:
            if str(e) == "no_api_key":
                self._send_json(
                    {"error": "no_api_key",
                     "message": "未提供 API key：请点右上角「返回首页」重新填写后再进入。"},
                    500,
                )
            elif str(e) == "no_azure":
                self._send_json(
                    {"error": "no_azure",
                     "message": "发音评测需要你自己的 Azure key：请点右上角「返回首页」，在「发音评测（可选）」里填写 key 和 region。"},
                    500,
                )
            else:
                self._send_json({"error": str(e)}, 500)
        except anthropic.AuthenticationError:
            self._send_json(
                {"error": "invalid_api_key",
                 "message": "API key 无效或已过期：请点右上角「返回首页」重新填写正确的 key。"},
                500,
            )
        except Exception as e:
            self._send_json({"error": "服务器错误：%s" % e}, 500)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))


def main():
    if not API_KEY:
        print("=" * 50)
        print("⚠️  尚未配置默认 API key。")
        print("    方式一：编辑 config.json，把 PASTE_YOUR_KEY_HERE 换成你的 Claude API key。")
        print("    方式二：不填默认 key，让每位使用者在进入页自带自己的 key。")
        print("    （网页仍可打开，但对话/翻译/出题会提示未配置。）")
        print("=" * 50)
    HOST = os.environ.get("HOST", "127.0.0.1")   # 云部署时设为 0.0.0.0
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print("✅ 服务已启动：http://%s:%d  （按 Ctrl+C 停止）" % (HOST, PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
