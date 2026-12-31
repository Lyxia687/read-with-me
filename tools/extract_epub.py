from __future__ import annotations

import argparse
import hashlib
import json
import posixpath
import re
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from tools.rwm_schema import BlockType, ExtractedBlock, SourceNote, StyleSpan

VOID_HTML_TAGS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "image",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)

BLOCK_CONTAINER_TAGS = frozenset(
    {
        "article",
        "aside",
        "blockquote",
        "body",
        "dd",
        "div",
        "dl",
        "dt",
        "figcaption",
        "figure",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "li",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "svg",
        "table",
        "ul",
    }
)

HEADING_TAGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})

NOTEREF_CLASSES = frozenset(
    {
        "duokan-footnote",
        "fnref",
        "footnote-ref",
        "footnoteref",
        "note-ref",
        "noteref",
    }
)

MEDIA_TYPE_EXTENSIONS = {
    "image/gif": ".gif",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/svg+xml": ".svg",
    "image/webp": ".webp",
}

TARGET_BATCH_CHARS = 4500


@dataclass(slots=True)
class _HtmlNode:
    tag: str
    attrs: dict[str, str] = field(default_factory=dict)
    children: list[_HtmlNode | str] = field(default_factory=list)


class _XhtmlTreeParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _HtmlNode(tag="document")
        self._stack: list[_HtmlNode] = [self.root]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        norm_tag = tag.lower()
        attr_map = {k.lower(): (v if v is not None else "") for k, v in attrs}
        node = _HtmlNode(tag=norm_tag, attrs=attr_map)
        self._stack[-1].children.append(node)
        if norm_tag not in VOID_HTML_TAGS:
            self._stack.append(node)

    def handle_startendtag(
        self, tag: str, attrs: list[tuple[str, str | None]]
    ) -> None:
        norm_tag = tag.lower()
        attr_map = {k.lower(): (v if v is not None else "") for k, v in attrs}
        node = _HtmlNode(tag=norm_tag, attrs=attr_map)
        self._stack[-1].children.append(node)

    def handle_endtag(self, tag: str) -> None:
        norm_tag = tag.lower()
        if norm_tag in VOID_HTML_TAGS:
            return
        for idx in range(len(self._stack) - 1, 0, -1):
            if self._stack[idx].tag == norm_tag:
                del self._stack[idx:]
                break

    def handle_data(self, data: str) -> None:
        if data:
            self._stack[-1].children.append(data)


def _parse_xhtml_tree(raw_html: str) -> _HtmlNode:
    parser = _XhtmlTreeParser()
    parser.feed(raw_html)
    parser.close()
    return parser.root


def _local_name(tag: str) -> str:
    if "}" in tag:
        tag = tag.split("}", 1)[1]
    if ":" in tag:
        tag = tag.split(":", 1)[1]
    return tag.lower()


def _resolve_zip_path(
    base_dir: str,
    href: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> str:
    raw_part = href.split("#", 1)[0].strip()
    raw_part = unquote(raw_part)
    if not raw_part:
        return ""
    joined = (
        posixpath.normpath(posixpath.join(base_dir, raw_part))
        if base_dir
        else posixpath.normpath(raw_part)
    )
    joined = joined.lstrip("/")
    if joined == ".":
        return ""
    if joined in zip_names:
        return joined
    return lower_map.get(joined.lower(), joined)


@dataclass(slots=True)
class _ManifestItem:
    id: str
    href: str
    zip_path: str
    media_type: str
    properties: set[str]


@dataclass(slots=True)
class _TocCandidate:
    zip_path: str
    fragment: str
    depth: int
    order: int
    label: str


def _read_zip_text(zf: zipfile.ZipFile, zip_path: str) -> str:
    raw = zf.read(zip_path)
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _find_opf_path(
    zf: zipfile.ZipFile, zip_names: set[str], lower_map: dict[str, str]
) -> str:
    container_key = lower_map.get("meta-inf/container.xml")
    if container_key:
        root = ET.fromstring(_read_zip_text(zf, container_key))
        for elem in root.iter():
            if _local_name(elem.tag) == "rootfile":
                full_path = elem.attrib.get("full-path", "").strip()
                if full_path:
                    return _resolve_zip_path("", full_path, zip_names, lower_map)
    for name in zf.namelist():
        if name.lower().endswith(".opf"):
            return name
    raise ValueError("Invalid EPUB: missing META-INF/container.xml and .opf package")


def _parse_opf(
    zf: zipfile.ZipFile,
    opf_path: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> dict[str, Any]:
    opf_dir = posixpath.dirname(opf_path)
    root = ET.fromstring(_read_zip_text(zf, opf_path))
    unique_id_ref = root.attrib.get("unique-identifier", "").strip()

    metadata_el: ET.Element | None = None
    manifest_el: ET.Element | None = None
    spine_el: ET.Element | None = None
    guide_el: ET.Element | None = None
    for child in root:
        lname = _local_name(child.tag)
        if lname == "metadata":
            metadata_el = child
        elif lname == "manifest":
            manifest_el = child
        elif lname == "spine":
            spine_el = child
        elif lname == "guide":
            guide_el = child

    refines_props: dict[tuple[str, str], str] = {}
    meta_cover_ref = ""
    titles: list[tuple[str, str]] = []
    creators: list[tuple[str, str, str]] = []
    publishers: list[str] = []
    languages: list[str] = []
    dates: list[str] = []
    identifiers: list[tuple[str, str]] = []

    if metadata_el is not None:
        for elem in metadata_el:
            lname = _local_name(elem.tag)
            text_val = (elem.text or "").strip()
            elem_id = elem.attrib.get("id", "").strip()
            if lname == "meta":
                name_attr = elem.attrib.get("name", "").strip().lower()
                content_attr = elem.attrib.get("content", "").strip()
                if name_attr == "cover" and content_attr:
                    meta_cover_ref = content_attr
                refines = elem.attrib.get("refines", "").strip()
                prop = elem.attrib.get("property", "").strip().lower()
                if refines.startswith("#") and prop and text_val:
                    refines_props[(refines[1:], prop)] = text_val
            elif lname == "title" and text_val:
                titles.append((elem_id, text_val))
            elif lname == "creator" and text_val:
                role = ""
                for attr_k, attr_v in elem.attrib.items():
                    if _local_name(attr_k) == "role":
                        role = attr_v.strip().lower()
                        break
                creators.append((elem_id, text_val, role))
            elif lname == "publisher" and text_val:
                publishers.append(text_val)
            elif lname == "language" and text_val:
                languages.append(text_val)
            elif lname == "date" and text_val:
                dates.append(text_val)
            elif lname == "identifier" and text_val:
                identifiers.append((elem_id, text_val))

    main_title = ""
    subtitle = ""
    for tid, tval in titles:
        ttype = refines_props.get((tid, "title-type"), "").lower()
        if ttype == "subtitle" and not subtitle:
            subtitle = tval
        elif not main_title:
            main_title = tval

    authors: list[str] = []
    translators: list[str] = []
    other_creators: list[str] = []
    for cid, cval, role in creators:
        effective_role = role or refines_props.get((cid, "role"), "").lower()
        if effective_role == "trl":
            translators.append(cval)
        elif effective_role in ("", "aut"):
            authors.append(cval)
        else:
            other_creators.append(cval)
    if not authors and other_creators:
        authors = other_creators

    chosen_identifier = ""
    if unique_id_ref:
        for iid, ival in identifiers:
            if iid == unique_id_ref:
                chosen_identifier = ival
                break
    if not chosen_identifier and identifiers:
        chosen_identifier = identifiers[0][1]

    manifest_by_id: dict[str, _ManifestItem] = {}
    manifest_by_path: dict[str, _ManifestItem] = {}
    if manifest_el is not None:
        for elem in manifest_el:
            if _local_name(elem.tag) != "item":
                continue
            item_id = elem.attrib.get("id", "").strip()
            href = elem.attrib.get("href", "").strip()
            if not href:
                continue
            media_type = elem.attrib.get("media-type", "").strip().lower()
            props = set(elem.attrib.get("properties", "").split())
            zpath = _resolve_zip_path(opf_dir, href, zip_names, lower_map)
            mitem = _ManifestItem(
                id=item_id,
                href=href,
                zip_path=zpath,
                media_type=media_type,
                properties=props,
            )
            if item_id:
                manifest_by_id[item_id] = mitem
            if zpath:
                manifest_by_path[zpath] = mitem

    spine_idrefs: list[str] = []
    spine_toc_id = ""
    if spine_el is not None:
        spine_toc_id = spine_el.attrib.get("toc", "").strip()
        for elem in spine_el:
            if _local_name(elem.tag) == "itemref":
                idref = elem.attrib.get("idref", "").strip()
                if idref:
                    spine_idrefs.append(idref)

    guide_cover_paths: set[str] = set()
    if guide_el is not None:
        for elem in guide_el:
            if _local_name(elem.tag) == "reference":
                ref_type = elem.attrib.get("type", "").strip().lower()
                href = elem.attrib.get("href", "").strip()
                if "cover" in ref_type and href:
                    gpath = _resolve_zip_path(opf_dir, href, zip_names, lower_map)
                    if gpath:
                        guide_cover_paths.add(gpath)

    return {
        "opf_dir": opf_dir,
        "metadata": {
            "title": main_title or "未命名图书",
            "subtitle": subtitle,
            "author": ", ".join(authors),
            "translator": ", ".join(translators),
            "publisher": publishers[0] if publishers else "",
            "language": languages[0] if languages else "zh",
            "identifier": chosen_identifier,
            "date": dates[0] if dates else "",
        },
        "meta_cover_ref": meta_cover_ref,
        "manifest_by_id": manifest_by_id,
        "manifest_by_path": manifest_by_path,
        "spine_idrefs": spine_idrefs,
        "spine_toc_id": spine_toc_id,
        "guide_cover_paths": guide_cover_paths,
    }


def _find_html_nodes(node: _HtmlNode, tag: str) -> list[_HtmlNode]:
    found: list[_HtmlNode] = []
    for child in node.children:
        if isinstance(child, _HtmlNode):
            if child.tag == tag:
                found.append(child)
            found.extend(_find_html_nodes(child, tag))
    return found


def _plain_text_of_node(
    node: _HtmlNode, skipped_nodes: set[int] | None = None
) -> str:
    if skipped_nodes and id(node) in skipped_nodes:
        return ""
    if node.tag in ("style", "script"):
        return ""
    parts: list[str] = []
    for child in node.children:
        if isinstance(child, str):
            parts.append(child)
        else:
            parts.append(_plain_text_of_node(child, skipped_nodes))
    return "".join(parts)


def _parse_ncx_candidates(
    zf: zipfile.ZipFile,
    ncx_path: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> list[_TocCandidate]:
    ncx_dir = posixpath.dirname(ncx_path)
    root = ET.fromstring(_read_zip_text(zf, ncx_path))
    candidates: list[_TocCandidate] = []
    order_counter = 0

    def walk_navpoints(parent: ET.Element, depth: int) -> None:
        nonlocal order_counter
        for child in parent:
            if _local_name(child.tag) != "navpoint":
                continue
            label = ""
            src = ""
            for sub in child:
                sname = _local_name(sub.tag)
                if sname == "navlabel":
                    for tnode in sub:
                        if _local_name(tnode.tag) == "text" and tnode.text:
                            label = tnode.text.strip()
                            break
                elif sname == "content":
                    src = sub.attrib.get("src", "").strip()
            if src and label:
                frag = unquote(src.split("#", 1)[1]).strip() if "#" in src else ""
                zpath = _resolve_zip_path(ncx_dir, src, zip_names, lower_map)
                if zpath:
                    candidates.append(
                        _TocCandidate(
                            zip_path=zpath,
                            fragment=frag,
                            depth=depth,
                            order=order_counter,
                            label=label,
                        )
                    )
                    order_counter += 1
            walk_navpoints(child, depth + 1)

    for elem in root:
        if _local_name(elem.tag) == "navmap":
            walk_navpoints(elem, 0)
    return candidates


def _parse_nav_candidates(
    zf: zipfile.ZipFile,
    nav_path: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> list[_TocCandidate]:
    nav_dir = posixpath.dirname(nav_path)
    tree = _parse_xhtml_tree(_read_zip_text(zf, nav_path))
    nav_nodes = _find_html_nodes(tree, "nav")
    target_nav: _HtmlNode | None = None
    for n in nav_nodes:
        epub_type = n.attrs.get("epub:type", "") or n.attrs.get("type", "")
        role = n.attrs.get("role", "")
        if "toc" in epub_type.lower().split() or role.lower() == "doc-toc":
            target_nav = n
            break
    if target_nav is None and nav_nodes:
        target_nav = nav_nodes[0]
    if target_nav is None:
        return []

    candidates: list[_TocCandidate] = []
    order_counter = 0

    def walk_list(container: _HtmlNode, depth: int) -> None:
        nonlocal order_counter
        for child in container.children:
            if not isinstance(child, _HtmlNode):
                continue
            if child.tag in ("ol", "ul"):
                walk_list(child, depth)
            elif child.tag == "li":
                anchor_found = False
                for li_child in child.children:
                    if not isinstance(li_child, _HtmlNode):
                        continue
                    if li_child.tag == "a" and not anchor_found:
                        href = li_child.attrs.get("href", "").strip()
                        label = re.sub(
                            r"\s+", " ", _plain_text_of_node(li_child)
                        ).strip()
                        if href and label:
                            frag = (
                                unquote(href.split("#", 1)[1]).strip()
                                if "#" in href
                                else ""
                            )
                            zpath = _resolve_zip_path(
                                nav_dir, href, zip_names, lower_map
                            )
                            if zpath:
                                candidates.append(
                                    _TocCandidate(
                                        zip_path=zpath,
                                        fragment=frag,
                                        depth=depth,
                                        order=order_counter,
                                        label=label,
                                    )
                                )
                                order_counter += 1
                        anchor_found = True
                    elif li_child.tag in ("ol", "ul"):
                        walk_list(li_child, depth + 1)

    walk_list(target_nav, 0)
    return candidates


def _resolve_toc_titles(
    zf: zipfile.ZipFile,
    opf_data: dict[str, Any],
    zip_names: set[str],
    lower_map: dict[str, str],
) -> dict[str, str]:
    manifest_by_id: dict[str, _ManifestItem] = opf_data["manifest_by_id"]
    candidates: list[_TocCandidate] = []

    nav_item: _ManifestItem | None = None
    ncx_item: _ManifestItem | None = None
    spine_toc_id: str = opf_data["spine_toc_id"]
    if spine_toc_id and spine_toc_id in manifest_by_id:
        ncx_item = manifest_by_id[spine_toc_id]

    for item in manifest_by_id.values():
        if "nav" in item.properties and nav_item is None:
            nav_item = item
        if (
            item.media_type == "application/x-dtbncx+xml"
            or item.href.lower().endswith(".ncx")
        ) and ncx_item is None:
            ncx_item = item

    if nav_item and nav_item.zip_path in zip_names:
        candidates.extend(
            _parse_nav_candidates(zf, nav_item.zip_path, zip_names, lower_map)
        )
    if not candidates and ncx_item and ncx_item.zip_path in zip_names:
        candidates.extend(
            _parse_ncx_candidates(zf, ncx_item.zip_path, zip_names, lower_map)
        )

    grouped: dict[str, list[_TocCandidate]] = {}
    for cand in candidates:
        grouped.setdefault(cand.zip_path, []).append(cand)

    titles_by_path: dict[str, str] = {}
    for zpath, group in grouped.items():
        bare = [c for c in group if not c.fragment]
        if bare:
            # Prefer deepest nested label for bare chapter href; tie-break by earliest TOC order
            best = max(bare, key=lambda c: (c.depth, -c.order))
            titles_by_path[zpath] = best.label
        else:
            # When only #fragment entries exist, pick deepest label sharing the first fragment
            first_frag = group[0].fragment
            same_first = [c for c in group if c.fragment == first_frag]
            best = max(same_first, key=lambda c: (c.depth, -c.order))
            titles_by_path[zpath] = best.label
    return titles_by_path


def _detect_cover_zip_path(
    zf: zipfile.ZipFile,
    opf_data: dict[str, Any],
    zip_names: set[str],
    lower_map: dict[str, str],
) -> str | None:
    manifest_by_id: dict[str, _ManifestItem] = opf_data["manifest_by_id"]
    manifest_by_path: dict[str, _ManifestItem] = opf_data["manifest_by_path"]

    # 1. EPUB 3 properties="cover-image"
    for item in manifest_by_id.values():
        if "cover-image" in item.properties and item.zip_path in zip_names:
            return item.zip_path

    # 2. EPUB 2 <meta name="cover" content="..."/>
    meta_cover = opf_data["meta_cover_ref"]
    if meta_cover:
        if meta_cover in manifest_by_id:
            candidate = manifest_by_id[meta_cover]
            if candidate.media_type.startswith("image/") and candidate.zip_path in zip_names:
                return candidate.zip_path
        resolved = _resolve_zip_path(
            opf_data["opf_dir"], meta_cover, zip_names, lower_map
        )
        if resolved in zip_names:
            mitem = manifest_by_path.get(resolved)
            if mitem is None or mitem.media_type.startswith("image/"):
                return resolved

    # 3. Manifest item with common cover image ID
    for cover_id in ("cover", "cover-image", "cover_image", "cover-img"):
        item = manifest_by_id.get(cover_id)
        if item and item.media_type.startswith("image/") and item.zip_path in zip_names:
            return item.zip_path

    # 4. Guide cover XHTML or first spine titlepage wrapping an image
    candidate_xhtmls = list(opf_data["guide_cover_paths"])
    for idref in opf_data["spine_idrefs"][:2]:
        mitem = manifest_by_id.get(idref)
        if mitem and mitem.zip_path in zip_names:
            bname = posixpath.basename(mitem.zip_path).lower()
            if "titlepage" in bname or "cover" in bname or "cover" in mitem.id.lower():
                candidate_xhtmls.append(mitem.zip_path)

    for xhtml_path in candidate_xhtmls:
        if xhtml_path not in zip_names:
            continue
        tree = _parse_xhtml_tree(_read_zip_text(zf, xhtml_path))
        imgs = _extract_image_refs_from_tree(
            tree, posixpath.dirname(xhtml_path), zip_names, lower_map
        )
        if imgs:
            return imgs[0]

    return None


def _extract_image_refs_from_tree(
    node: _HtmlNode,
    doc_dir: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> list[str]:
    refs: list[str] = []
    for child in node.children:
        if isinstance(child, _HtmlNode):
            if child.tag == "img":
                src = child.attrs.get("src", "").strip()
                if src:
                    zpath = _resolve_zip_path(doc_dir, src, zip_names, lower_map)
                    if zpath in zip_names:
                        refs.append(zpath)
            elif child.tag == "image":
                src = (
                    child.attrs.get("xlink:href", "").strip()
                    or child.attrs.get("href", "").strip()
                )
                if src:
                    zpath = _resolve_zip_path(doc_dir, src, zip_names, lower_map)
                    if zpath in zip_names:
                        refs.append(zpath)
            refs.extend(
                _extract_image_refs_from_tree(child, doc_dir, zip_names, lower_map)
            )
    return refs


def _node_epub_types(node: _HtmlNode) -> set[str]:
    vals: set[str] = set()
    for k, v in node.attrs.items():
        if k in ("epub:type", "type", "role") or k.endswith(":type"):
            vals.update(v.lower().split())
    return vals


def _node_classes(node: _HtmlNode) -> set[str]:
    return set(node.attrs.get("class", "").lower().split())


def _mark_subtree_skipped(node: _HtmlNode, skipped: set[int]) -> None:
    skipped.add(id(node))
    for child in node.children:
        if isinstance(child, _HtmlNode):
            _mark_subtree_skipped(child, skipped)


def _extract_footnote_raw_text(node: _HtmlNode) -> str:
    backlink_skipped: set[int] = set()

    def find_backlinks(cur: _HtmlNode) -> None:
        for child in cur.children:
            if isinstance(child, _HtmlNode):
                if child.tag == "a":
                    role = child.attrs.get("role", "").lower()
                    cls = _node_classes(child)
                    txt = _plain_text_of_node(child).strip()
                    if (
                        role == "doc-backlink"
                        or "footnote-back" in cls
                        or "backlink" in cls
                        or txt in ("↩", "↑", "↵", "↩︎", "↩️")
                    ):
                        _mark_subtree_skipped(child, backlink_skipped)
                        continue
                find_backlinks(child)

    find_backlinks(node)
    paragraphs = [p for p in _find_html_nodes(node, "p") if id(p) not in backlink_skipped]
    if paragraphs:
        parts = [
            _plain_text_of_node(p, backlink_skipped).strip()
            for p in paragraphs
            if _plain_text_of_node(p, backlink_skipped).strip()
        ]
        return "\n".join(parts)
    return _plain_text_of_node(node, backlink_skipped).strip()


def _clean_footnote_text(raw_text: str, marker: str) -> str:
    cleaned = raw_text.replace("\xa0", " ").strip()
    cleaned = re.sub(r"[\s\xa0]*[↩↑↵\ufe0e\ufe0f]+[\s\xa0]*$", "", cleaned)
    cleaned = re.sub(r"[ \t]+", " ", cleaned).strip()

    clean_marker = marker.strip().strip("[]()（）")
    if clean_marker:
        esc = re.escape(clean_marker)
        cleaned = re.sub(
            rf"^(?:\[{esc}\]|\({esc}\)|（{esc}）|{esc}(?:[.、)）]\s*|\s+))\s*",
            "",
            cleaned,
        )
    else:
        cleaned = re.sub(r"^(?:\[\d+\]|\(\d+\)|\d+[.、)）]|\d+\s+)\s*", "", cleaned)
    return cleaned.strip()


def _resolve_note_href_target(
    href: str,
    doc_zip_path: str,
    doc_dir: str,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> tuple[str, str]:
    if "#" not in href:
        return doc_zip_path, ""
    raw_file, raw_frag = href.split("#", 1)
    note_id = unquote(raw_frag).strip()
    target_doc = (
        _resolve_zip_path(doc_dir, raw_file, zip_names, lower_map)
        if raw_file.strip()
        else doc_zip_path
    )
    return target_doc, note_id


def _collect_explicit_noteref_targets(
    doc_zip_path: str,
    body: _HtmlNode,
    zip_names: set[str],
    lower_map: dict[str, str],
) -> set[tuple[str, str]]:
    doc_dir = posixpath.dirname(doc_zip_path)
    targets: set[tuple[str, str]] = set()
    for anchor in _find_html_nodes(body, "a"):
        etypes = _node_epub_types(anchor)
        classes = _node_classes(anchor)
        if (etypes & {"noteref", "doc-noteref"}) or (classes & NOTEREF_CLASSES):
            href = anchor.attrs.get("href", "").strip()
            target_doc, note_id = _resolve_note_href_target(
                href, doc_zip_path, doc_dir, zip_names, lower_map
            )
            if target_doc and note_id:
                targets.add((target_doc, note_id))
    return targets


def _collect_footnotes_from_body(
    doc_zip_path: str,
    body: _HtmlNode,
    explicit_noteref_targets: set[tuple[str, str]],
) -> tuple[dict[tuple[str, str], str], set[int], bool]:
    footnotes_map: dict[tuple[str, str], str] = {}
    skipped_nodes: set[int] = set()
    had_footnotes = False

    def walk(node: _HtmlNode, in_footnotes_section: bool = False) -> None:
        nonlocal had_footnotes
        etypes = _node_epub_types(node)
        classes = _node_classes(node)
        node_id = node.attrs.get("id", "").strip()

        section_is_fn = in_footnotes_section or bool(
            etypes & {"footnotes", "endnotes", "rearnotes", "doc-endnotes"}
            or classes & {"footnotes", "endnotes"}
        )

        is_fn_item = False
        if node.tag == "aside" and (
            bool(etypes & {"footnote", "endnote", "rearnote", "doc-footnote", "doc-endnote"})
            or bool(classes & {"footnote", "endnote", "fn-item"})
            or (section_is_fn and bool(node_id))
            or (bool(node_id) and (doc_zip_path, node_id) in explicit_noteref_targets)
        ):
            is_fn_item = True
        elif node_id and (
            bool(etypes & {"footnote", "endnote", "rearnote", "doc-footnote", "doc-endnote"})
            or (section_is_fn and node.tag in ("li", "div", "p", "aside"))
            or (
                node.tag in ("div", "p", "li")
                and bool(classes & {"footnote", "endnote", "fn-item"})
            )
        ):
            is_fn_item = True

        if is_fn_item:
            had_footnotes = True
            if node_id:
                footnotes_map[(doc_zip_path, node_id)] = _extract_footnote_raw_text(node)
            _mark_subtree_skipped(node, skipped_nodes)
            return

        if section_is_fn and node.tag in ("section", "div", "ol", "ul"):
            had_footnotes = True
            # Recurse to harvest individual footnote items, then skip the wrapper too
            for child in node.children:
                if isinstance(child, _HtmlNode):
                    walk(child, True)
            skipped_nodes.add(id(node))
            return

        for child in node.children:
            if isinstance(child, _HtmlNode):
                walk(child, section_is_fn)

    walk(body, False)
    return footnotes_map, skipped_nodes, had_footnotes


def _is_noteref_anchor(
    node: _HtmlNode,
    doc_zip_path: str,
    doc_dir: str,
    zip_names: set[str],
    lower_map: dict[str, str],
    book_footnotes: dict[tuple[str, str], str],
) -> bool:
    if node.tag != "a":
        return False
    etypes = _node_epub_types(node)
    if etypes & {"noteref", "doc-noteref"}:
        return True
    classes = _node_classes(node)
    if classes & NOTEREF_CLASSES:
        return True
    href = node.attrs.get("href", "").strip()
    if "#" in href:
        target_doc, frag = _resolve_note_href_target(
            href, doc_zip_path, doc_dir, zip_names, lower_map
        )
        if frag and (target_doc, frag) in book_footnotes:
            marker_txt = _plain_text_of_node(node).strip()
            if 0 < len(marker_txt) <= 10 and re.match(
                r"^[\[\(（]?(\d+|[①-⑳*†‡§]|注\d+)[\]\)）]?$", marker_txt
            ):
                return True
    return False


def _normalize_inline_text_chunk(chunk: str) -> str:
    if "\n" not in chunk and "\r" not in chunk and "\t" not in chunk:
        return chunk
    return re.sub(r"[\r\n\t ]+", " ", chunk)


def _extract_inline_content(
    nodes: list[_HtmlNode | str],
    doc_zip_path: str,
    doc_dir: str,
    zip_names: set[str],
    lower_map: dict[str, str],
    book_footnotes: dict[tuple[str, str], str],
    skipped_nodes: set[int],
    initial_bold: bool = False,
    initial_italic: bool = False,
) -> tuple[str, list[StyleSpan], list[SourceNote]]:
    chars: list[str] = []
    char_styles: list[tuple[bool, bool]] = []
    raw_notes: list[tuple[int, str, str, str]] = []

    def visit(item: _HtmlNode | str, bold: bool, italic: bool) -> None:
        if isinstance(item, str):
            norm = _normalize_inline_text_chunk(item)
            for ch in norm:
                chars.append(ch)
                char_styles.append((bold, italic))
            return

        if id(item) in skipped_nodes or item.tag in ("style", "script"):
            return

        if item.tag == "br":
            chars.append("\n")
            char_styles.append((bold, italic))
            return

        if _is_noteref_anchor(
            item, doc_zip_path, doc_dir, zip_names, lower_map, book_footnotes
        ):
            marker = _plain_text_of_node(item).strip()
            href = item.attrs.get("href", "").strip()
            target_doc, parsed_note_id = _resolve_note_href_target(
                href, doc_zip_path, doc_dir, zip_names, lower_map
            )
            note_id = parsed_note_id or (
                item.attrs.get("id", "").strip() or f"note_{len(raw_notes) + 1}"
            )
            raw_fn = (
                book_footnotes.get((target_doc, parsed_note_id), "")
                if parsed_note_id
                else ""
            )
            cleaned_fn = _clean_footnote_text(raw_fn, marker)
            raw_notes.append((len(chars), note_id, marker, cleaned_fn))
            return

        next_bold = bold or (item.tag in ("strong", "b"))
        next_italic = italic or (item.tag in ("em", "i", "cite", "dfn"))
        for child in item.children:
            visit(child, next_bold, next_italic)

    for entry in nodes:
        visit(entry, initial_bold, initial_italic)

    raw_text = "".join(chars)
    stripped_leading = raw_text.lstrip()
    if not stripped_leading:
        return "", [], []

    start_trim = len(raw_text) - len(stripped_leading)
    end_trim = len(raw_text.rstrip())
    final_text = raw_text[start_trim:end_trim]
    trimmed_styles = char_styles[start_trim:end_trim]

    styles: list[StyleSpan] = []
    idx = 0
    total_len = len(trimmed_styles)
    while idx < total_len:
        is_bold, is_italic = trimmed_styles[idx]
        if not is_bold and not is_italic:
            idx += 1
            continue
        end_idx = idx + 1
        while end_idx < total_len and trimmed_styles[end_idx] == (is_bold, is_italic):
            end_idx += 1
        span: StyleSpan = {"start": idx, "end": end_idx}
        if is_bold:
            span["bold"] = True
        if is_italic:
            span["italic"] = True
        styles.append(span)
        idx = end_idx

    source_notes: list[SourceNote] = []
    for raw_offset, note_id, marker, fn_text in raw_notes:
        adj_offset = max(0, min(len(final_text), raw_offset - start_trim))
        source_notes.append(
            {
                "noteId": note_id,
                "marker": marker,
                "offset": adj_offset,
                "text": fn_text,
            }
        )

    return final_text, styles, source_notes


def _has_epigraph_attribution(text: str, node: _HtmlNode) -> bool:
    if ("——《" in text) or ("——" in text and "right" in _node_classes(node)):
        return True
    for p in _find_html_nodes(node, "p"):
        p_txt = _plain_text_of_node(p).strip()
        if "——《" in p_txt or (
            "right" in _node_classes(p) and p_txt.startswith(("——", "—", "--"))
        ):
            return True
    return False


def _is_cover_wrapper_document(
    manifest_item: _ManifestItem,
    tree: _HtmlNode,
    body_text_chars: int,
    doc_images: list[str],
    cover_zip_path: str | None,
    guide_cover_paths: set[str],
) -> bool:
    if body_text_chars >= 20:
        return False

    bname = posixpath.basename(manifest_item.zip_path).lower()
    item_id_lower = manifest_item.id.lower()
    is_cover_named = (
        "titlepage" in bname
        or "cover" in bname
        or "titlepage" in item_id_lower
        or "cover" in item_id_lower
        or manifest_item.zip_path in guide_cover_paths
    )

    has_calibre_cover_meta = False
    for meta in _find_html_nodes(tree, "meta"):
        if (
            meta.attrs.get("name", "").lower() == "calibre:cover"
            and meta.attrs.get("content", "").lower() == "true"
        ):
            has_calibre_cover_meta = True
            break

    only_wraps_cover_or_image = bool(doc_images) and (
        cover_zip_path is None or all(img == cover_zip_path for img in doc_images)
    )

    if body_text_chars == 0 and (
        is_cover_named or has_calibre_cover_meta or only_wraps_cover_or_image or not doc_images
    ):
        return True

    if is_cover_named or has_calibre_cover_meta or only_wraps_cover_or_image:
        return True

    return False


class _AssetExporter:
    def __init__(self, zf: zipfile.ZipFile, out_dir: Path, cover_zip_path: str | None) -> None:
        self._zf = zf
        self._out_dir = out_dir
        self._assets_dir = out_dir / "assets"
        self._assets_dir.mkdir(parents=True, exist_ok=True)
        self.cover_zip_path = cover_zip_path
        self._exported_map: dict[str, str] = {}
        self._used_names: set[str] = set()
        self.assets_list: list[str] = []

    def export_asset(self, zip_path: str) -> str | None:
        if not zip_path or zip_path == self.cover_zip_path:
            return None
        if zip_path in self._exported_map:
            return self._exported_map[zip_path]
        try:
            raw_bytes = self._zf.read(zip_path)
        except KeyError:
            return None

        base_name = posixpath.basename(zip_path) or "image.bin"
        stem, ext = posixpath.splitext(base_name)
        candidate = base_name
        counter = 2
        while candidate.lower() in self._used_names:
            candidate = f"{stem}_{counter}{ext}"
            counter += 1
        self._used_names.add(candidate.lower())

        target = self._assets_dir / candidate
        target.write_bytes(raw_bytes)
        rel_path = f"assets/{candidate}"
        self._exported_map[zip_path] = rel_path
        self.assets_list.append(rel_path)
        return rel_path


def _extract_blocks_from_body(
    body: _HtmlNode,
    chapter_id: str,
    doc_zip_path: str,
    doc_dir: str,
    zip_names: set[str],
    lower_map: dict[str, str],
    book_footnotes: dict[tuple[str, str], str],
    skipped_nodes: set[int],
    asset_exporter: _AssetExporter,
) -> tuple[list[ExtractedBlock], str]:
    has_h2 = len(_find_html_nodes(body, "h2")) > 0
    seen_first_h2 = False
    blocks: list[ExtractedBlock] = []
    first_h1_text = ""

    def next_block_id() -> str:
        return f"{chapter_id}-b{len(blocks) + 1:04d}"

    def emit_inline_block(
        nodes: list[_HtmlNode | str],
        block_type: BlockType,
        level: int | None = None,
    ) -> None:
        nonlocal first_h1_text
        text, styles, source_notes = _extract_inline_content(
            nodes,
            doc_zip_path,
            doc_dir,
            zip_names,
            lower_map,
            book_footnotes,
            skipped_nodes,
        )
        if not text:
            return
        if block_type == "heading" and level == 1 and not first_h1_text:
            first_h1_text = text
        blocks.append(
            ExtractedBlock(
                type=block_type,
                id=next_block_id(),
                text=text,
                level=level,
                styles=styles,
                sourceNotes=source_notes,
            )
        )

    def emit_images_in_node(node: _HtmlNode, caption: str | None = None) -> None:
        img_paths = _extract_image_refs_from_tree(node, doc_dir, zip_names, lower_map)
        for zpath in img_paths:
            rel_src = asset_exporter.export_asset(zpath)
            if rel_src:
                alt_text = ""
                for img_el in _find_html_nodes(node, "img"):
                    if img_el.attrs.get("alt", "").strip():
                        alt_text = img_el.attrs["alt"].strip()
                        break
                blocks.append(
                    ExtractedBlock(
                        type="image",
                        id=next_block_id(),
                        text=caption or alt_text,
                        src=rel_src,
                        caption=caption,
                    )
                )

    def walk(node: _HtmlNode, in_epigraph: bool = False) -> None:
        nonlocal seen_first_h2
        if id(node) in skipped_nodes or node.tag in ("style", "script", "head", "hr"):
            return

        etypes = _node_epub_types(node)
        classes = _node_classes(node)
        node_epigraph = in_epigraph or bool(
            "epigraph" in etypes or "epigraph" in classes
        )
        if (
            not node_epigraph
            and has_h2
            and not seen_first_h2
            and node.tag in ("div", "blockquote", "section")
            and ("quote" in classes or node.tag == "blockquote")
        ):
            combined_txt = _plain_text_of_node(node, skipped_nodes)
            if _has_epigraph_attribution(combined_txt, node):
                node_epigraph = True

        if node.tag in HEADING_TAGS:
            lvl = int(node.tag[1])
            if lvl == 2:
                seen_first_h2 = True
            emit_inline_block(node.children, "heading", level=lvl)
            return

        if node.tag == "figure":
            cap_nodes = _find_html_nodes(node, "figcaption")
            cap_text = ""
            if cap_nodes:
                cap_text, _, _ = _extract_inline_content(
                    cap_nodes[0].children,
                    doc_zip_path,
                    doc_dir,
                    zip_names,
                    lower_map,
                    book_footnotes,
                    skipped_nodes,
                )
            img_paths = _extract_image_refs_from_tree(node, doc_dir, zip_names, lower_map)
            if img_paths:
                emit_images_in_node(node, caption=cap_text or None)
                return

        if node.tag in ("img", "image", "svg"):
            emit_images_in_node(node)
            return

        has_block_children = node.tag in ("li", "dd", "dt") and any(
            isinstance(child, _HtmlNode)
            and (child.tag in BLOCK_CONTAINER_TAGS or child.tag in ("img", "image"))
            for child in node.children
        )
        if (
            node.tag in ("p", "li", "dt", "dd", "figcaption", "pre")
            and not has_block_children
        ):
            p_type: BlockType = "epigraph" if node_epigraph else "paragraph"
            if (
                p_type == "paragraph"
                and has_h2
                and not seen_first_h2
                and node.tag == "p"
            ):
                preview_txt = _plain_text_of_node(node, skipped_nodes).strip()
                if "——《" in preview_txt:
                    p_type = "epigraph"
            emit_inline_block(node.children, p_type)
            emit_images_in_node(node)
            return

        if node.tag == "table":
            for tr in _find_html_nodes(node, "tr"):
                cells: list[str] = []
                for cell in tr.children:
                    if isinstance(cell, _HtmlNode) and cell.tag in ("td", "th"):
                        ctxt, _, _ = _extract_inline_content(
                            cell.children,
                            doc_zip_path,
                            doc_dir,
                            zip_names,
                            lower_map,
                            book_footnotes,
                            skipped_nodes,
                        )
                        if ctxt:
                            cells.append(ctxt)
                if cells:
                    blocks.append(
                        ExtractedBlock(
                            type="paragraph",
                            id=next_block_id(),
                            text=" | ".join(cells),
                        )
                    )
            return

        # Generic container (body, section, div, blockquote, ul, ol, etc.)
        inline_buffer: list[_HtmlNode | str] = []

        def flush_inline_buffer() -> None:
            if not inline_buffer:
                return
            btype: BlockType = "epigraph" if node_epigraph else "paragraph"
            emit_inline_block(inline_buffer, btype)
            inline_buffer.clear()

        for child in node.children:
            if isinstance(child, _HtmlNode) and (
                child.tag in BLOCK_CONTAINER_TAGS or child.tag in ("img", "image")
            ):
                flush_inline_buffer()
                walk(child, node_epigraph)
            else:
                inline_buffer.append(child)
        flush_inline_buffer()

    walk(body, False)
    return blocks, first_h1_text


def _slice_chapter_into_batches(
    chapter: dict[str, Any],
    max_sections_per_batch: int,
    start_batch_number: int,
    target_chars: int = TARGET_BATCH_CHARS,
) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = chapter["blocks"]
    if not blocks:
        return []

    has_h2 = any(b["type"] == "heading" and b.get("level") == 2 for b in blocks)
    raw_batches: list[tuple[list[dict[str, Any]], int]] = []

    if has_h2:
        # Build units: pre-first-h2 blocks + each h2 section
        pre_h2_blocks: list[dict[str, Any]] = []
        section_units: list[list[dict[str, Any]]] = []
        current_section: list[dict[str, Any]] | None = None

        for blk in blocks:
            if blk["type"] == "heading" and blk.get("level") == 2:
                if current_section is not None:
                    section_units.append(current_section)
                current_section = [blk]
            else:
                if current_section is None:
                    pre_h2_blocks.append(blk)
                else:
                    current_section.append(blk)
        if current_section is not None:
            section_units.append(current_section)

        if pre_h2_blocks:
            pre_chars = sum(len(b["text"]) for b in pre_h2_blocks)
            if section_units and pre_chars <= target_chars:
                section_units[0] = pre_h2_blocks + section_units[0]
            else:
                # Slice oversized pre-h2 intro by paragraph before h2 sections
                cur_intro: list[dict[str, Any]] = []
                cur_intro_chars = 0
                for blk in pre_h2_blocks:
                    blen = len(blk["text"])
                    if (
                        cur_intro
                        and cur_intro[-1]["type"] != "heading"
                        and cur_intro_chars + blen > target_chars
                    ):
                        raw_batches.append((cur_intro, 0))
                        cur_intro = []
                        cur_intro_chars = 0
                    cur_intro.append(blk)
                    cur_intro_chars += blen
                if cur_intro:
                    raw_batches.append((cur_intro, 0))

        acc_blocks: list[dict[str, Any]] = []
        acc_sections = 0
        acc_chars = 0

        for unit in section_units:
            unit_chars = sum(len(b["text"]) for b in unit)
            if acc_blocks and (
                acc_sections + 1 > max_sections_per_batch
                or acc_chars + unit_chars > target_chars
            ):
                raw_batches.append((acc_blocks, acc_sections))
                acc_blocks = []
                acc_sections = 0
                acc_chars = 0
            acc_blocks.extend(unit)
            acc_sections += 1
            acc_chars += unit_chars

        if acc_blocks:
            raw_batches.append((acc_blocks, acc_sections))
    else:
        cur_blocks: list[dict[str, Any]] = []
        cur_chars = 0
        for blk in blocks:
            blen = len(blk["text"])
            if (
                cur_blocks
                and cur_blocks[-1]["type"] != "heading"
                and cur_chars + blen > target_chars
            ):
                raw_batches.append((cur_blocks, 0))
                cur_blocks = []
                cur_chars = 0
            cur_blocks.append(blk)
            cur_chars += blen
        if cur_blocks:
            raw_batches.append((cur_blocks, 0))

    result: list[dict[str, Any]] = []
    for offset, (b_blocks, sec_count) in enumerate(raw_batches):
        batch_num = start_batch_number + offset
        batch_id = f"batch_{batch_num:02d}"
        result.append(
            {
                "batchId": batch_id,
                "chapterId": chapter["id"],
                "chapterTitle": chapter["title"],
                "sectionCount": sec_count,
                "charCount": sum(len(b["text"]) for b in b_blocks),
                "blocks": b_blocks,
            }
        )
    return result


def _compute_book_id(metadata: dict[str, str], epub_path: Path) -> str:
    seed = metadata.get("identifier") or f"{metadata.get('title', '')}:{epub_path.name}"
    digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:12]
    return f"rwm-{digest}"


def extract_epub(
    epub_path: Path | str,
    out_dir: Path | str,
    max_sections_per_batch: int = 5,
) -> dict[str, Any]:
    epub_file = Path(epub_path)
    output_dir = Path(out_dir)
    if not epub_file.is_file():
        raise FileNotFoundError(f"EPUB file not found: {epub_file}")
    if max_sections_per_batch < 1:
        raise ValueError("max_sections_per_batch must be >= 1")

    output_dir.mkdir(parents=True, exist_ok=True)
    batches_dir = output_dir / "batches"
    batches_dir.mkdir(parents=True, exist_ok=True)
    for stale in batches_dir.glob("batch_*.json"):
        stale.unlink()

    with zipfile.ZipFile(epub_file, "r") as zf:
        zip_names = set(zf.namelist())
        lower_map = {name.lower(): name for name in zf.namelist()}

        opf_path = _find_opf_path(zf, zip_names, lower_map)
        opf_data = _parse_opf(zf, opf_path, zip_names, lower_map)
        toc_titles = _resolve_toc_titles(zf, opf_data, zip_names, lower_map)
        cover_zip_path = _detect_cover_zip_path(zf, opf_data, zip_names, lower_map)

        cover_filename: str | None = None
        if cover_zip_path and cover_zip_path in zip_names:
            cover_item = opf_data["manifest_by_path"].get(cover_zip_path)
            ext = posixpath.splitext(cover_zip_path)[1].lower()
            if not ext and cover_item:
                ext = MEDIA_TYPE_EXTENSIONS.get(cover_item.media_type, ".jpg")
            if not ext:
                ext = ".jpg"
            cover_filename = f"cover{ext}"
            (output_dir / cover_filename).write_bytes(zf.read(cover_zip_path))

        asset_exporter = _AssetExporter(zf, output_dir, cover_zip_path)

        chapters: list[dict[str, Any]] = []
        seen_spine_paths: set[str] = set()
        manifest_by_id: dict[str, _ManifestItem] = opf_data["manifest_by_id"]
        manifest_by_path: dict[str, _ManifestItem] = opf_data["manifest_by_path"]

        # Pre-scan all non-nav XHTML/HTML manifest documents to build a book-wide
        # footnote map and identify cross-file noteref targets before extracting blocks.
        parsed_docs: dict[str, tuple[_HtmlNode, _HtmlNode]] = {}
        for mitem in manifest_by_path.values():
            if "nav" in mitem.properties or not mitem.zip_path or mitem.zip_path not in zip_names:
                continue
            is_html_doc = mitem.media_type in (
                "application/xhtml+xml",
                "text/html",
            ) or mitem.zip_path.lower().endswith((".xhtml", ".html", ".htm"))
            if not is_html_doc:
                continue
            doc_tree = _parse_xhtml_tree(_read_zip_text(zf, mitem.zip_path))
            doc_bodies = _find_html_nodes(doc_tree, "body")
            if doc_bodies:
                parsed_docs[mitem.zip_path] = (doc_tree, doc_bodies[0])

        explicit_noteref_targets: set[tuple[str, str]] = set()
        for doc_zpath, (_, doc_body) in parsed_docs.items():
            explicit_noteref_targets.update(
                _collect_explicit_noteref_targets(
                    doc_zpath, doc_body, zip_names, lower_map
                )
            )

        book_footnotes: dict[tuple[str, str], str] = {}
        doc_footnote_state: dict[str, tuple[set[int], bool]] = {}
        for doc_zpath, (_, doc_body) in parsed_docs.items():
            fn_map, doc_skipped, had_fn = _collect_footnotes_from_body(
                doc_zpath, doc_body, explicit_noteref_targets
            )
            book_footnotes.update(fn_map)
            doc_footnote_state[doc_zpath] = (doc_skipped, had_fn)

        for idref in opf_data["spine_idrefs"]:
            mitem = manifest_by_id.get(idref)
            if mitem is None or not mitem.zip_path or mitem.zip_path not in zip_names:
                continue
            if "nav" in mitem.properties:
                continue
            if mitem.zip_path in seen_spine_paths:
                continue
            seen_spine_paths.add(mitem.zip_path)

            if mitem.zip_path in parsed_docs:
                tree, body = parsed_docs[mitem.zip_path]
            else:
                tree = _parse_xhtml_tree(_read_zip_text(zf, mitem.zip_path))
                bodies = _find_html_nodes(tree, "body")
                if not bodies:
                    continue
                body = bodies[0]

            doc_dir = posixpath.dirname(mitem.zip_path)
            doc_images = _extract_image_refs_from_tree(
                body, doc_dir, zip_names, lower_map
            )
            skipped_nodes, had_footnotes = doc_footnote_state.get(
                mitem.zip_path, (set(), False)
            )
            non_css_body_text = re.sub(
                r"\s+", "", _plain_text_of_node(body, skipped_nodes)
            )

            if _is_cover_wrapper_document(
                manifest_item=mitem,
                tree=tree,
                body_text_chars=len(non_css_body_text),
                doc_images=doc_images,
                cover_zip_path=cover_zip_path,
                guide_cover_paths=opf_data["guide_cover_paths"],
            ):
                if cover_filename is None and doc_images:
                    cover_zip_path = doc_images[0]
                    asset_exporter.cover_zip_path = cover_zip_path
                    ext = posixpath.splitext(cover_zip_path)[1].lower() or ".jpg"
                    cover_filename = f"cover{ext}"
                    (output_dir / cover_filename).write_bytes(zf.read(cover_zip_path))
                continue

            chapter_order = len(chapters) + 1
            chapter_id = f"ch{chapter_order:03d}"
            extracted_blocks, first_h1_text = _extract_blocks_from_body(
                body=body,
                chapter_id=chapter_id,
                doc_zip_path=mitem.zip_path,
                doc_dir=doc_dir,
                zip_names=zip_names,
                lower_map=lower_map,
                book_footnotes=book_footnotes,
                skipped_nodes=skipped_nodes,
                asset_exporter=asset_exporter,
            )

            if not extracted_blocks:
                continue
            if had_footnotes and all(blk.type == "heading" for blk in extracted_blocks):
                continue

            chapter_title = (
                toc_titles.get(mitem.zip_path)
                or first_h1_text
                or f"第 {chapter_order} 章"
            )
            serialized_blocks = [blk.to_dict() for blk in extracted_blocks]
            char_count = sum(len(b["text"]) for b in serialized_blocks)

            chapters.append(
                {
                    "id": chapter_id,
                    "title": chapter_title,
                    "order": chapter_order,
                    "sourceHref": mitem.zip_path,
                    "charCount": char_count,
                    "blocks": serialized_blocks,
                }
            )

    batch_rel_paths: list[str] = []
    next_batch_num = 1
    for chapter in chapters:
        ch_batches = _slice_chapter_into_batches(
            chapter=chapter,
            max_sections_per_batch=max_sections_per_batch,
            start_batch_number=next_batch_num,
        )
        for batch in ch_batches:
            batch_filename = f"{batch['batchId']}.json"
            (batches_dir / batch_filename).write_text(
                json.dumps(batch, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            batch_rel_paths.append(f"batches/{batch_filename}")
        next_batch_num += len(ch_batches)

    metadata = opf_data["metadata"]
    book_raw: dict[str, Any] = {
        "bookId": _compute_book_id(metadata, epub_file),
        "metadata": metadata,
        "coverFile": cover_filename,
        "assets": asset_exporter.assets_list,
        "chapters": chapters,
        "batches": batch_rel_paths,
    }

    (output_dir / "book_raw.json").write_text(
        json.dumps(book_raw, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return book_raw


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Losslessly extract an EPUB 2/3 archive into structured JSON and work batches."
    )
    parser.add_argument("--epub", required=True, help="Path to input .epub file")
    parser.add_argument("--out", required=True, help="Output directory for extracted raw data")
    parser.add_argument(
        "--max-sections-per-batch",
        type=int,
        default=5,
        help="Maximum number of h2 sections per batch file (default: 5)",
    )
    args = parser.parse_args(argv)

    book_raw = extract_epub(
        epub_path=Path(args.epub),
        out_dir=Path(args.out),
        max_sections_per_batch=args.max_sections_per_batch,
    )
    total_chars = sum(ch["charCount"] for ch in book_raw["chapters"])
    print(
        f"Extracted '{book_raw['metadata']['title']}': "
        f"{len(book_raw['chapters'])} chapters, "
        f"{len(book_raw['batches'])} batches, "
        f"{total_chars} chars -> {args.out}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
