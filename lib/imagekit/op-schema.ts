import { z } from 'zod';
import type { ImageOp } from './transformations';

// Validation for ImageKit operations sent from the browser (the Edit Image dialog).

const prompt = z.string().trim().min(1).max(500);
const size = z.number().int().min(16).max(4096);
const color = z.string().regex(/^#?[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);

export const imageOpSchema: z.ZodType<ImageOp> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('remove_background') }),
  z.object({ type: z.literal('change_background'), prompt }),
  z.object({ type: z.literal('edit'), prompt }),
  z.object({ type: z.literal('generative_fill'), width: size, height: size, prompt: prompt.nullable().optional() }),
  z.object({ type: z.literal('upscale') }),
  z.object({ type: z.literal('retouch') }),
  z.object({ type: z.literal('drop_shadow') }),
  z.object({
    type: z.literal('resize'),
    width: size,
    height: size,
    focus: z.enum(['auto', 'face', 'center']).optional(),
    mode: z.enum(['crop', 'pad']).optional(),
    background: color.nullable().optional(),
  }),
  z.object({ type: z.literal('rotate'), degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]) }),
  z.object({ type: z.literal('flip'), direction: z.enum(['h', 'v', 'h_v']) }),
  z.object({ type: z.literal('blur'), amount: z.number().min(1).max(100) }),
  z.object({ type: z.literal('sharpen'), amount: z.number().min(1).max(100).nullable().optional() }),
  z.object({ type: z.literal('contrast') }),
  z.object({ type: z.literal('grayscale') }),
  z.object({ type: z.literal('radius'), amount: z.union([z.number().min(1).max(2000), z.literal('max')]) }),
  z.object({ type: z.literal('border'), width: z.number().int().min(1).max(200), color }),
  z.object({ type: z.literal('background'), color }),
  z.object({
    type: z.literal('add_text'),
    text: z.string().trim().min(1).max(200),
    position: z.enum(['top', 'center', 'bottom']).nullable().optional(),
    size: z.number().int().min(8).max(400).nullable().optional(),
    color: color.nullable().optional(),
    background: color.nullable().optional(),
  }),
]) as z.ZodType<ImageOp>;
