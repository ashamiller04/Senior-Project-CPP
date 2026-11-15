import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exercisesDirectory = path.join(root, 'src', 'memory-leaks', 'exercises');
const files = (await readdir(exercisesDirectory))
  .filter(file => file.endsWith('.json'))
  .sort();

if (files.length === 0) {
  throw new Error(`No exercise files found in ${exercisesDirectory}`);
}

const exercises = await Promise.all(files.map(async file => {
  const exercise = JSON.parse(await readFile(path.join(exercisesDirectory, file), 'utf8'));
  for (const field of ['title', 'prompt', 'code', 'solution']) {
    if (typeof exercise[field] !== 'string' || exercise[field].length === 0) {
      throw new Error(`${file} must contain a non-empty ${field}`);
    }
  }
  if (!Array.isArray(exercise.addedLines) || !exercise.addedLines.every(line => typeof line === 'string')) {
    throw new Error(`${file} must contain an addedLines string array`);
  }
  return exercise;
}));

console.log(`Validated ${exercises.length} memory-leak exercises.`);
