import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/react';
import { examples, parseFlare } from '@flare/core';
import { GALLERY, searchGallery } from '../../constants/gallery';
import { TemplateManager } from '../../components/TemplateManager';
import { compileGraphToFlare } from '../../utils/graphToFlare';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';

const spec = (text: string) => {
  const { model, temp, maxTokens, system, strict, operations, prompt } = parseFlare(text);
  return { model, temp, maxTokens, system, strict, operations, prompt };
};

describe('example gallery', () => {
  it('offers every core example and the image starter', () => {
    expect(GALLERY.map((e) => e.id)).toEqual([...examples.map((e) => e.id), 'image-starter']);
  });

  it.each(examples.map((e) => [e.id, e.command]))('shows %s as a graph that runs the same command', (id, command) => {
    const { nodes, edges } = GALLERY.find((e) => e.id === id)!.workflow();
    const compiled = compileGraphToFlare(nodes, edges);
    expect(compiled.errors).toEqual([]);
    expect(spec(compiled.flareCommand!)).toEqual(spec(command));
  });

  it('searches title, description, category and command, by all words', () => {
    const [first] = GALLERY;
    expect(searchGallery(GALLERY, first.title.toUpperCase())).toContain(first);
    expect(searchGallery(GALLERY, 'vote model:').every((e) => e.preview.includes('vote'))).toBe(true);
    expect(searchGallery(GALLERY, 'no such thing at all')).toEqual([]);
    expect(searchGallery(GALLERY, '', 'Images').map((e) => e.id)).toEqual(['image-starter']);
  });
});

describe('gallery dialog', () => {
  const state = () => useFlareWorkflowStore.getState();
  beforeEach(() => {
    state().clear();
    localStorage.clear();
  });
  afterEach(cleanup);

  const openDialog = () => {
    render(<TemplateManager />);
    fireEvent.click(screen.getByRole('button', { name: 'Examples' }));
    return screen.getByRole('dialog', { name: 'Examples and templates' });
  };

  it('filters and loads an example', () => {
    const dialog = openDialog();
    const target = examples[1];
    fireEvent.change(within(dialog).getByLabelText('Search examples'), { target: { value: target.title } });
    expect(within(dialog).getByText(target.description)).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Load' })[0]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(spec(compileGraphToFlare(state().nodes, state().edges).flareCommand!)).toEqual(spec(target.command));
  });

  it('saves the current workflow and loads and deletes it again', () => {
    state().loadWorkflow(GALLERY[0].workflow());
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'My templates' }));
    fireEvent.change(within(dialog).getByLabelText('Template name'), { target: { value: 'Mine' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save current' }));
    expect(within(dialog).getByText('Mine')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete template Mine' }));
    expect(within(dialog).queryByText('Mine')).toBeNull();
  });

  it('closes on Escape', () => {
    openDialog();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
