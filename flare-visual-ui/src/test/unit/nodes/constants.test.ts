import { describe, it, expect } from 'vitest';
import {
  POST_PROCESSING_OPERATIONS,
  getOperationById,
  getOperationColor,
  operationRequiresMultipleModels
} from '../../../constants/postProcessing';

describe('Post-Processing Operations', () => {
  it('should have all 7 operations defined', () => {
    expect(POST_PROCESSING_OPERATIONS.length).toBe(7);
  });

  it('should have expected operation IDs', () => {
    const expectedOps = ['sum', 'vote', 'comb', 'diff', 'exp', 'filter'];
    const actualOps = POST_PROCESSING_OPERATIONS.map(op => op.id);

    expectedOps.forEach(expected => {
      expect(actualOps).toContain(expected);
    });
  });

  it('should get operation by ID', () => {
    const op = getOperationById('sum');
    expect(op).toBeDefined();
    expect(op?.id).toBe('sum');
    expect(op?.name).toBe('Summarize');
  });

  it('should return undefined for non-existent operation', () => {
    const op = getOperationById('invalid-op');
    expect(op).toBeUndefined();
  });

  it('should get operation color', () => {
    const color = getOperationColor('vote');
    expect(color).toBeDefined();
    expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('should check if operation requires multiple models', () => {
    const voteRequiresMultiple = operationRequiresMultipleModels('vote');
    expect(voteRequiresMultiple).toBe(true);

    const sumRequiresMultiple = operationRequiresMultipleModels('sum');
    expect(sumRequiresMultiple).toBe(false);
  });

  it('should have icons for all operations', () => {
    POST_PROCESSING_OPERATIONS.forEach(op => {
      expect(op.icon).toBeDefined();
      expect(op.icon.length).toBeGreaterThan(0);
    });
  });

  it('should have descriptions for all operations', () => {
    POST_PROCESSING_OPERATIONS.forEach(op => {
      expect(op.description).toBeDefined();
      expect(op.description.length).toBeGreaterThan(10);
    });
  });
});
