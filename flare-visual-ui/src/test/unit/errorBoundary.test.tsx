import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../../components/ErrorBoundary';

function Broken(): never {
  throw new Error('bad node');
}

describe('ErrorBoundary', () => {
  it('shows a reset screen instead of a blank page', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('bad node');
    expect(screen.getByRole('button', { name: 'Reset workflow' })).toBeInTheDocument();
    spy.mockRestore();
  });
});
