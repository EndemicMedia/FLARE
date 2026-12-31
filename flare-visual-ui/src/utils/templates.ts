/** The user's saved templates, kept in this browser. */
import type { StoredTemplate } from '../constants/gallery';
import { logger } from './logger';

const TEMPLATES_STORAGE_KEY = 'flare_templates';

export function readTemplates(): StoredTemplate[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TEMPLATES_STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as StoredTemplate[]) : [];
  } catch {
    return [];
  }
}

export function writeTemplates(templates: StoredTemplate[]): void {
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch (err) {
    logger.error('Failed to write templates to localStorage:', err);
  }
}
