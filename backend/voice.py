"""
Voice I/O for the voice assistant, through the Groq API key already used by the agent:
speech-to-text with Whisper and natural text-to-speech with Orpheus. Both are on
Groq's free tier; the browser falls back to its own speech engine when either is
unavailable or rate limited.
"""
from __future__ import annotations

import os
import re
from typing import Optional

import market

GROQ = "https://api.groq.com/openai/v1"
STT_MODEL = "whisper-large-v3-turbo"
TTS_MODEL = "canopylabs/orpheus-v1-english"
VOICES = ("hannah", "diana", "autumn", "troy", "daniel", "austin")
MAX_AUDIO = 8 * 1024 * 1024
TTS_LIMIT = 200  # characters per request (Orpheus limit)


class VoiceError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _key() -> str:
    key = os.getenv("GROQ_API_KEY")
    if not key:
        raise VoiceError(503, "Voice service is not configured")
    return key


async def transcribe(audio: bytes, mime: str, language: Optional[str] = None) -> str:
    if not audio:
        raise VoiceError(400, "No audio received")
    if len(audio) > MAX_AUDIO:
        raise VoiceError(413, "Recording is too long")
    ext = "mp4" if "mp4" in mime else "ogg" if "ogg" in mime else "wav" if "wav" in mime else "webm"
    data = {"model": STT_MODEL, "response_format": "verbose_json", "temperature": "0",
            "prompt": "VITTIYA stock market app. NSE, BSE, Nifty, Sensex, IPO, GMP, SIP, paper trading, rupees, crore, lakh."}
    if language in ("en", "hi"):
        data["language"] = language
    r = await market.client().post(f"{GROQ}/audio/transcriptions", headers={"Authorization": f"Bearer {_key()}"},
                                   data=data, files={"file": (f"speech.{ext}", audio, mime or "audio/webm")}, timeout=30)
    if r.status_code != 200:
        raise VoiceError(429 if r.status_code == 429 else 502, f"Transcription failed ({r.status_code})")
    return _spoken_text(r.json())


def _spoken_text(result: dict) -> str:
    """The transcript without segments Whisper itself marks as probably not speech
    (it tends to invent "Thank you." for background noise)."""
    segments = result.get("segments")
    if not isinstance(segments, list) or not segments:
        return (result.get("text") or "").strip()
    kept = [str(s.get("text") or "").strip() for s in segments
            if not (float(s.get("no_speech_prob") or 0) > 0.6 and float(s.get("avg_logprob") or 0) < -0.7)]
    return " ".join(t for t in kept if t).strip()


def _clean(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1", text)
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[*_`#>|]", "", text)
    text = re.sub(r"₹\s?([\d,]+(?:\.\d+)?)", r"\1 rupees", text).replace("₹", "rupees ").replace("%", " percent")
    return re.sub(r"\s+", " ", text).strip()[:TTS_LIMIT]


async def speak(text: str, voice: str = "hannah") -> bytes:
    text = _clean(text)
    if not text:
        raise VoiceError(400, "Nothing to say")
    r = await market.client().post(f"{GROQ}/audio/speech", headers={"Authorization": f"Bearer {_key()}"},
                                   json={"model": TTS_MODEL, "input": text, "voice": voice if voice in VOICES else "hannah",
                                         "response_format": "wav"}, timeout=30)
    if r.status_code != 200:
        raise VoiceError(429 if r.status_code == 429 else 502, f"Speech failed ({r.status_code}): {r.text[:160]}")
    return r.content
