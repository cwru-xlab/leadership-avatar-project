import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { createSSEHeaders } from "../../llm/common";
import { resolveAttemptLanguage } from "@/lib/languages";

export const maxDuration = 60;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  timeout: 30_000,
  maxRetries: 1,
});

export interface TranscriptionStreamResponse {
  type: "start" | "delta" | "done" | "error";
  delta?: string;
  text?: string;
  timestamp: string;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const audioFile = formData.get("audio") as File;
    const attemptLanguage = resolveAttemptLanguage(
      formData.get("language") as string | null,
    );

    if (!audioFile) {
      return NextResponse.json({ error: "No audio file provided" }, { status: 400 });
    }

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        let accumulatedText = "";

        try {
          // Send start message
          const startMessage: TranscriptionStreamResponse = {
            type: "start",
            timestamp: new Date().toISOString(),
          };
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(startMessage)}\n\n`)
          );

          // Create real streaming transcription
          const transcriptionStream = await openai.audio.transcriptions.create({
            file: audioFile,
            model: "gpt-4o-transcribe",
            // Pin the attempt's language: left unset, silence or noise gets
            // transcribed as invented phrases in whatever language the model
            // drifts to. It is a strong hint, not a hard guarantee — the
            // client-side level gate is what keeps silence out of here.
            language: attemptLanguage.code,
            stream: true,
          });

          // Handle real stream events
          // Never log `event`: its deltas are the student's own words.
          for await (const event of transcriptionStream) {

            if (event.type === "transcript.text.delta") {
              // Add the delta to accumulated text
              accumulatedText += event.delta;

              const deltaMessage: TranscriptionStreamResponse = {
                type: "delta",
                delta: event.delta,
                text: accumulatedText,
                timestamp: new Date().toISOString(),
              };
              
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(deltaMessage)}\n\n`)
              );
            } else if (event.type === "transcript.text.done") {
              // Final complete text
              const finalText = event.text;

              const doneMessage: TranscriptionStreamResponse = {
                type: "done",
                text: finalText,
                timestamp: new Date().toISOString(),
              };
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(doneMessage)}\n\n`)
              );
              break;
            }
          }

        } catch (error) {
          console.error("Transcription error:", error);
          const errorMessage: TranscriptionStreamResponse = {
            type: "error",
            timestamp: new Date().toISOString(),
          };
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(errorMessage)}\n\n`)
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: createSSEHeaders(),
    });

  } catch (error) {
    console.error("API Error:", error);
    return NextResponse.json(
      { error: "Failed to process audio" },
      { status: 500 }
    );
  }
} 