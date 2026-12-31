from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Mapping, NotRequired, TypedDict

BlockType = Literal["heading", "paragraph", "epigraph", "image"]


class StyleSpan(TypedDict):
    start: int
    end: int
    bold: NotRequired[bool]
    italic: NotRequired[bool]


class SourceNote(TypedDict):
    noteId: str
    marker: str
    offset: int
    text: str


@dataclass(slots=True)
class ExtractedBlock:
    type: BlockType
    id: str
    text: str
    level: int | None = None
    styles: list[StyleSpan] = field(default_factory=list)
    sourceNotes: list[SourceNote] = field(default_factory=list)
    src: str | None = None
    caption: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "type": self.type,
            "id": self.id,
            "text": self.text,
        }
        if self.level is not None:
            payload["level"] = self.level
        if self.styles:
            payload["styles"] = [dict(span) for span in self.styles]
        if self.sourceNotes:
            payload["sourceNotes"] = [dict(note) for note in self.sourceNotes]
        if self.src is not None:
            payload["src"] = self.src
        if self.caption is not None:
            payload["caption"] = self.caption
        return payload

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> ExtractedBlock:
        return cls(
            type=data["type"],
            id=str(data["id"]),
            text=str(data.get("text", "")),
            level=int(data["level"]) if data.get("level") is not None else None,
            styles=list(data.get("styles", [])),
            sourceNotes=list(data.get("sourceNotes", [])),
            src=str(data["src"]) if data.get("src") is not None else None,
            caption=str(data["caption"]) if data.get("caption") is not None else None,
        )


@dataclass(slots=True)
class AnnotationSpec:
    id: str
    blockId: str
    startOffset: int
    endOffset: int
    exactQuote: str
    layer1Title: str
    layer1: str
    layer2Label: str | None = None
    layer2: str | None = None
    sourceNote: str | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "blockId": self.blockId,
            "startOffset": self.startOffset,
            "endOffset": self.endOffset,
            "exactQuote": self.exactQuote,
            "layer1Title": self.layer1Title,
            "layer1": self.layer1,
        }
        if self.layer2Label is not None:
            payload["layer2Label"] = self.layer2Label
        if self.layer2 is not None:
            payload["layer2"] = self.layer2
        if self.sourceNote is not None:
            payload["sourceNote"] = self.sourceNote
        return payload

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> AnnotationSpec:
        return cls(
            id=str(data["id"]),
            blockId=str(data["blockId"]),
            startOffset=int(data.get("startOffset", -1)),
            endOffset=int(data.get("endOffset", -1)),
            exactQuote=str(data["exactQuote"]),
            layer1Title=str(data["layer1Title"]),
            layer1=str(data["layer1"]),
            layer2Label=(
                str(data["layer2Label"]) if data.get("layer2Label") is not None else None
            ),
            layer2=str(data["layer2"]) if data.get("layer2") is not None else None,
            sourceNote=(
                str(data["sourceNote"]) if data.get("sourceNote") is not None else None
            ),
        )


def serialize_block(block: ExtractedBlock | Mapping[str, Any]) -> dict[str, Any]:
    if isinstance(block, ExtractedBlock):
        return block.to_dict()
    return ExtractedBlock.from_dict(block).to_dict()


def serialize_annotation(
    annotation: AnnotationSpec | Mapping[str, Any],
) -> dict[str, Any]:
    if isinstance(annotation, AnnotationSpec):
        return annotation.to_dict()
    return AnnotationSpec.from_dict(annotation).to_dict()
