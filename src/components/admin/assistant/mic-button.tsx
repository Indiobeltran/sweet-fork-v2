"use client";

import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// Minimal shape of the Web Speech API (not in TypeScript's DOM types everywhere).
type Recognition = {
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  start: () => void;
  stop: () => void;
};
type RecognitionConstructor = new () => Recognition;

function getRecognition(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

/**
 * Tap to talk, tap to stop. Adds what she says to the text box.
 * Renders nothing where the browser has no speech recognition, so there is never a dead button.
 */
export function MicButton({ onText }: Readonly<{ onText: (text: string) => void }>) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  useEffect(() => {
    setSupported(Boolean(getRecognition()));
    return () => recognitionRef.current?.abort();
  }, []);

  if (!supported) return null;

  const start = () => {
    const Constructor = getRecognition();
    if (!Constructor) return;
    const recognition = new Constructor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      const heard = Array.from(event.results)
        .filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (heard) onText(heard);
    };
    recognition.onerror = (event) => {
      setError(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "The mic is blocked. Allow it in your browser settings."
          : event.error === "no-speech"
            ? "I didn't hear anything. Tap the mic and try again."
            : "The mic didn't work. You can type instead.",
      );
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setError(null);
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setError("The mic didn't work. You can type instead.");
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-pressed={listening}
        className={`btn-soft min-h-14 w-full justify-center gap-2 text-base ${listening ? "!border-[var(--brand-rose-deep)] !text-[var(--brand-rose-deep)]" : ""}`}
        onClick={() => (listening ? recognitionRef.current?.stop() : start())}
      >
        {listening ? <Square className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
        {listening ? "Listening… tap to stop" : "Tap to talk"}
      </button>
      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--brand-rose-deep)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Appends a spoken phrase to what is already typed. */
export const appendSpoken = (current: string, heard: string) => (current.trim() ? `${current.trim()} ${heard}` : heard);
