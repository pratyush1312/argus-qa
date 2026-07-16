import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface StructuredRequest {
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  name: string;
  schema: Record<string, unknown>;
  system: string;
  prompt: string;
  screenshots?: string[];
  maximumOutputTokens?: number;
}

function mediaType(file: string): 'image/png' | 'image/jpeg' | 'image/webp' {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webp') return 'image/webp';
  return 'image/png';
}

export async function requestStructuredJson<T>(request: StructuredRequest): Promise<T> {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is required for model-powered review or repair.');
  let OpenAI: typeof import('openai').default;
  try {
    ({ default: OpenAI } = await import('openai'));
  } catch {
    throw new Error('The optional openai package is not installed. Reinstall Argus with optional dependencies to use external AI review.');
  }
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const userContent: Array<Record<string, unknown>> = [{ type: 'input_text', text: request.prompt }];
  for (const screenshot of request.screenshots ?? []) {
    const image = await readFile(screenshot);
    userContent.push({
      type: 'input_image',
      image_url: `data:${mediaType(screenshot)};base64,${image.toString('base64')}`,
      detail: 'high',
    });
  }

  const response = await client.responses.create({
    model: request.model,
    reasoning: { effort: request.effort },
    store: false,
    max_output_tokens: request.maximumOutputTokens ?? 24_000,
    input: [
      { role: 'system', content: [{ type: 'input_text', text: request.system }] },
      { role: 'user', content: userContent },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: request.name,
        strict: true,
        schema: request.schema,
      },
    },
  } as never);
  if (!response.output_text) throw new Error('The model returned no structured output.');
  return JSON.parse(response.output_text) as T;
}
