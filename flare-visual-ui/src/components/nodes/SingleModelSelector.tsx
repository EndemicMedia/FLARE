/**
 * Single Model Selector Component
 * 
 * Searchable dropdown for selecting a single model from the relay.
 */

import { memo, useState, useEffect, useRef } from 'react';
import { FiChevronDown, FiSearch } from 'react-icons/fi';
import { patterns } from '@flare/core';
import { fetchAvailableModels, FALLBACK_MODELS, searchModels, type ModelOption } from '../../services/modelService';

interface SingleModelSelectorProps {
    selectedModel: string | null;
    onModelChange: (model: string) => void;
    /** When set, "no model" is a choice of its own, shown with this text. */
    unsetLabel?: string;
    onUnset?: () => void;
}

// Search field and list, in screen pixels.
const DROPDOWN_HEIGHT = 300;
// Prevent drag from blocking interactions
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();
// Prevent wheel from triggering React Flow zoom
const stopWheelPropagation = (e: React.WheelEvent) => e.stopPropagation();

export const SingleModelSelector = memo(function SingleModelSelector({
    selectedModel,
    onModelChange,
    unsetLabel,
    onUnset
}: SingleModelSelectorProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [opensUp, setOpensUp] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    // Fetch models on mount
    useEffect(() => {
        const loadModels = async () => {
            setIsLoading(true);
            try {
                const models = await fetchAvailableModels();
                setAvailableModels(models);
            } catch (error) {
                console.error('Failed to load models:', error);
            } finally {
                setIsLoading(false);
            }
        };
        loadModels();
    }, []);

    // Close dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
                setSearchQuery('');
            }
        };
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                // Back to the button that opened the list, if the focus was in it.
                if (dropdownRef.current?.contains(document.activeElement)) {
                    dropdownRef.current.querySelector<HTMLButtonElement>('.model-selector-button')?.focus();
                }
                setIsOpen(false);
                setSearchQuery('');
            }
        };
        // Capture phase: the canvas stops mousedown before it would bubble here.
        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleEscape);
        };
    }, []);

    // Focus input when dropdown opens
    useEffect(() => {
        if (isOpen && inputRef.current) {
            inputRef.current.focus();
        }
    }, [isOpen]);

    const listFailed = availableModels === FALLBACK_MODELS;
    const filteredModels = searchModels(availableModels, searchQuery);
    const currentModel = availableModels.find(m => m.id === selectedModel);

    // Any id can be typed: the relay may serve models its list does not name.
    const typed = searchQuery.trim();
    const canUseTyped = patterns.modelId.test(typed) && !availableModels.some(m => m.id === typed);

    const close = () => {
        setIsOpen(false);
        setSearchQuery('');
    };

    const handleSelect = (modelId: string) => {
        onModelChange(modelId);
        close();
    };

    // Up and down move between the search field and the choices.
    const moveFocus = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        e.stopPropagation();
        const items = [...e.currentTarget.querySelectorAll<HTMLElement>('input, .model-option')];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    };

    const handleEnter = () => {
        const match = filteredModels.find(m => m.id === typed);
        if (match) handleSelect(match.id);
        else if (canUseTyped) handleSelect(typed);
        else if (filteredModels[0]) handleSelect(filteredModels[0].id);
    };

    return (
        <div className="single-model-selector" ref={dropdownRef}>
            {/* Selected Model Display */}
            <button
                type="button"
                className="model-selector-button nodrag"
                aria-expanded={isOpen}
                aria-haspopup="listbox"
                aria-label={`Model: ${selectedModel ?? unsetLabel ?? 'Select a model'}`}
                onClick={(e) => {
                    const { top, bottom } = e.currentTarget.getBoundingClientRect();
                    const below = window.innerHeight - bottom;
                    setOpensUp(below < DROPDOWN_HEIGHT && top > below);
                    setIsOpen(!isOpen);
                }}
                onMouseDown={stopPropagation}
            >
                {currentModel ? (
                    <div className="selected-model-display">
                        <div
                            className="model-color-dot"
                            style={{ backgroundColor: currentModel.color }}
                        />
                        <span className="model-name">{currentModel.name}</span>
                    </div>
                ) : selectedModel ? (
                    // Saved workflows can name a model the list does not have.
                    <span className="model-name">{selectedModel}</span>
                ) : (
                    <span className="placeholder">{unsetLabel ?? 'Select a model...'}</span>
                )}
                <FiChevronDown size={16} className={isOpen ? 'rotated' : ''} />
            </button>

            {/* Dropdown Menu */}
            {isOpen && (
                <div className={`model-dropdown-menu nowheel nodrag ${opensUp ? 'opens-up' : ''}`} onMouseDown={stopPropagation} onWheel={stopWheelPropagation} onKeyDown={moveFocus}>
                    {/* Search Input */}
                    <div className="model-search">
                        <FiSearch size={14} />
                        <input
                            ref={inputRef}
                            type="text"
                            placeholder="Search models..."
                            aria-label="Search or type a model id"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleEnter(); }}
                            onMouseDown={stopPropagation}
                        />
                    </div>

                    {listFailed && !isLoading && (
                        <p className="model-empty" role="status">
                            Could not load the model list. Only the routing aliases are shown; any id can be typed.
                        </p>
                    )}

                    {/* Models List */}
                    <div className="model-list" role="listbox" aria-label="Models">
                        {unsetLabel && !typed && (
                            <button
                                type="button"
                                role="option"
                                aria-selected={!selectedModel}
                                className={`model-option ${selectedModel ? '' : 'selected'}`}
                                onClick={() => { onUnset?.(); close(); }}
                                onMouseDown={stopPropagation}
                            >
                                <div className="model-option-info">
                                    <div className="model-option-name">{unsetLabel}</div>
                                </div>
                            </button>
                        )}
                        {canUseTyped && (
                            <button
                                type="button"
                                role="option"
                                aria-selected={false}
                                className="model-option typed-model"
                                onClick={() => handleSelect(typed)}
                                onMouseDown={stopPropagation}
                            >
                                <div className="model-option-info">
                                    <div className="model-option-name">Use "{typed}"</div>
                                    <div className="model-option-desc">Sent to the relay as typed</div>
                                </div>
                            </button>
                        )}
                        {isLoading ? (
                            <div className="model-loading">Loading models...</div>
                        ) : filteredModels.length === 0 ? (
                            <div className="model-empty">No models found</div>
                        ) : (
                            filteredModels.map(model => {
                                const isSelected = model.id === selectedModel;
                                return (
                                    <button
                                        key={model.id}
                                        type="button"
                                        role="option"
                                        aria-selected={isSelected}
                                        className={`model-option ${isSelected ? 'selected' : ''}`}
                                        onClick={() => handleSelect(model.id)}
                                        onMouseDown={stopPropagation}
                                    >
                                        <div
                                            className="model-color-dot"
                                            style={{ backgroundColor: model.color }}
                                        />
                                        <div className="model-option-info">
                                            <div className="model-option-name">{model.name}</div>
                                            <div className="model-option-desc">{model.description}</div>
                                        </div>
                                        {isSelected && <span className="model-check">✓</span>}
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
});
