"""Incrementally sync this repository's global skill card. Requires PyYAML."""

import argparse
import errno
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import yaml

BASE = Path(__file__).resolve().parents[1]
CARD = BASE.parents[2] / "global-skills-cheatsheet.md"
STATE = BASE / "descriptions.json"
HEAD = re.compile(r"^(## [一二三四五六七八九十]+、.+)（\d+）$")
ROW = re.compile(
    r"\| \*\*(.+?)\*\* \| `([/$])([\w-]+)` \| (自动|手动 `[/$]`) \| (.+?) \| `(.+?)` \|"
)


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def broken_link(path, warn):
    if not path.is_symlink():
        return False
    try:
        path.stat()
    except OSError as exc:
        if exc.errno not in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP):
            raise
        if warn:
            print(f"警告：跳过失效软链接 {path} -> {path.readlink()}", file=sys.stderr)
        return True
    return False


def scan(*, warn=True):
    skills = {}
    roots = set()
    for p in ("~/.agents/skills", "~/.gemini/config/skills"):
        root = Path(p).expanduser()
        if not broken_link(root, warn):
            roots.add(root.resolve(strict=True))
    for root in sorted(roots):
        for folder in sorted(root.iterdir()):
            if folder.name.startswith(".") or folder.is_file():
                continue
            path = folder / "SKILL.md"
            if broken_link(folder, warn) or broken_link(path, warn):
                continue
            parts = re.split(
                r"^---[ \t]*$", path.read_text(), maxsplit=2, flags=re.MULTILINE
            )
            require(len(parts) == 3 and not parts[0].strip(), f"无效元数据 {path}")
            meta = yaml.safe_load(parts[1])
            name, desc = meta["name"], meta["description"].strip()
            manual = meta.get("disable-model-invocation", False)
            require(
                re.fullmatch(r"[\w-]+", name) and desc and isinstance(manual, bool),
                str(path),
            )
            require(name not in skills, f"技能重名 {name}")
            dollar = re.search(r"仅在用户显式调用\s*\$" + re.escape(name) + r"\b", desc)
            mode = "$" if dollar else "/" if manual else ""
            skills[name] = (desc, mode)
    require(skills, "技能目录为空")
    return skills


def digest(desc):
    return hashlib.sha256(" ".join(desc.split()).encode()).hexdigest()[:20]


def plugins():
    try:
        raw = subprocess.check_output(
            ["agy", "plugin", "list"], text=True, stderr=subprocess.PIPE, timeout=20
        )
        blocks = re.split(r"^- ", raw, flags=re.MULTILINE)
        require(
            "Installed plugins:" in blocks[0] and len(blocks) > 1, "无法识别插件清单"
        )
        items = []
        for block in blocks[1:]:
            match = re.match(r"(\S+) \((enabled|disabled)[,)]", block)
            require(match, "无法识别插件状态")
            if match[2] == "enabled":
                count = re.search(r"(\d+) skills?\b", block)
                require(count, "无法确认插件技能数量")
                items.append(f"`{match[1]}`（{count[1]} 个技能）")
        return (
            "本次运行 `agy plugin list` 查到 "
            + ("和 ".join(items) or "0 个已启用插件")
            + "。"
        )
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        print(f"警告：保留原插件记录，{e}")
        return None


def parse(lines):
    groups, rows = [], {}
    for i, line in enumerate(lines):
        if HEAD.fullmatch(line):
            groups.append(i)
        elif line.startswith("|") and not line.startswith(("| 中文别名 |", "| :---")):
            m = ROW.fullmatch(line)
            require(m and groups, f"无法识别第 {i + 1} 行")
            alias, _prefix, name, _trigger, use, example = m.groups()
            require(name not in rows, f"重复条目 {name}")
            rows[name] = (
                i,
                {"group": len(groups), "alias": alias, "use": use, "example": example},
            )
    require(groups and rows, "速查卡格式异常")
    return groups, rows


def render(name, mode, fields):
    alias, use, example = [fields[k].strip() for k in ("alias", "use", "example")]
    cmd = (mode or "/") + name
    if mode and not re.match(re.escape(cmd) + r"(?:\s|$)", example):
        example = (
            cmd + " " + re.sub(r"^[/$]" + re.escape(name) + r"(?:\s|$)", "", example)
        )
    require(
        all(v and not re.search(r"[|\r\n]", v) for v in (alias, use, example)), name
    )
    trigger = f"手动 `{mode}`" if mode else "自动"
    return f"| **{alias}** | `{cmd}` | {trigger} | {use} | `{example}` |"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--edits", type=argparse.FileType("r"))
    args = ap.parse_args()
    edits = json.load(args.edits) if args.edits else {}
    original = CARD.read_text()
    lines = original.splitlines()
    groups, rows = parse(lines)
    skills = scan()
    old = json.loads(STATE.read_text()) if STATE.exists() else {}
    hashes = {n: digest(d) for n, (d, _) in sorted(skills.items())}
    pending = {n for n in skills if n not in rows or hashes[n] != old.get(n)}
    require(
        isinstance(edits, dict) and edits.keys() <= pending,
        "存在非待处理项，请重新检查",
    )
    added, removed = skills.keys() - rows.keys(), rows.keys() - skills.keys()
    changed = []
    for label, names in [
        ("新增", added),
        ("移除", removed),
        ("描述变化", pending - added),
    ]:
        if names:
            print(label, *sorted(names))
    if pending - edits.keys():
        for n in sorted(rows.keys() & skills.keys() - pending):
            i, fields = rows[n]
            if render(n, skills[n][1], fields) != lines[i]:
                print("触发变化", n, skills[n][1] or "自动")
        print("待补充，未写入", {g: lines[i] for g, i in enumerate(groups, 1)})
        for name in sorted(pending):
            desc, mode = skills[name]
            print(
                (mode or "/") + name,
                "手动" if mode else "自动",
                json.dumps(rows[name][1], ensure_ascii=False) if name in rows else "",
                desc,
            )
        return 2

    counts = [0] * len(groups)
    inserts = {}
    for name in removed:
        lines[rows[name][0]] = None
    for name, (_, mode) in sorted(skills.items()):
        fields = edits.get(name, {})
        allowed = (
            {"use", "example"} if name in rows else {"alias", "use", "example", "group"}
        )
        require(
            isinstance(fields, dict) and fields.keys() <= allowed, f"字段错误 {name}"
        )
        if name in rows:
            i, current = rows[name]
            fields = current | fields
            if (
                not mode
                and "| 手动 " in lines[i]
                and "example" not in edits.get(name, {})
            ):
                rest = re.sub(
                    r"^[/$]" + re.escape(name) + r"\s+", "", fields["example"]
                )
                fields["example"] = (
                    rest
                    if rest != fields["example"]
                    else "用 " + name + " 帮我" + current["alias"]
                )
        g = fields["group"]
        require(1 <= g <= len(groups), name)
        counts[g - 1] += 1
        row = render(name, mode, fields)
        if name in rows:
            if lines[i] != row:
                changed.append(name)
                lines[i] = row
        else:
            end = max(
                [groups[g - 1] + 2] + [j for j, r in rows.values() if r["group"] == g]
            )
            inserts.setdefault(end, []).append(row)
    for i, count in zip(groups, counts):
        lines[i] = HEAD.fullmatch(lines[i])[1] + f"（{count}）"
    plugin = plugins()
    out = []
    for i, line in enumerate(lines):
        if line is None:
            continue
        if line.startswith("> 数据来源"):
            line = re.sub(r"共 \*\*\d+ 个\*\*", f"共 **{len(skills)} 个**", line)
        elif line.startswith("## 已启用的插件"):
            line = re.sub(r"上面的 \d+ 个", f"上面的 {len(skills)} 个", line)
        elif (
            line.startswith("本次运行 `agy plugin list`") and plugin and plugin != line
        ):
            print("插件更新", plugin)
            line = plugin
        out.append(line)
        out.extend(inserts.get(i, []))
    result = "\n".join(out) + "\n"
    check_groups, check_rows = parse(out)
    require(
        check_rows.keys() == skills.keys()
        and len(check_groups) == len(groups)
        and f"共 **{len(skills)} 个**" in result,
        "条目或总数校验失败",
    )
    if changed:
        print("修改", *changed)
    summary = f"速查卡共 {len(skills)} 个技能"
    if original == result and old == hashes:
        print(f"{summary}，无变化")
        return
    if args.apply:
        require(scan(warn=False) == skills, "扫描期间技能目录变化，请重跑")
        require(CARD.read_text() == original, "笔记已变动，请重试")
        for path, data in [
            (CARD, result),
            (STATE, json.dumps(hashes, indent=2, sort_keys=True) + "\n"),
        ]:
            if not path.exists() or path.read_text() != data:
                temp = path.with_suffix(path.suffix + ".tmp")
                temp.write_text(data)
                temp.replace(path)
    print(summary + "，校验通过，" + ("已同步" if args.apply else "仅预览"))


if __name__ == "__main__":
    sys.exit(main())
