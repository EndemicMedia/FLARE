/**
 * Image Generation Node
 * 
 * Visual node for generating images as a relay media job
 */

import { memo, useEffect, useState } from 'react';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { FiImage, FiChevronDown, FiChevronRight, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { useHandleContextMenu } from '../../contexts/HandleContextMenuContext';
import type { ImageGenerationNodeData } from '../../types/nodes';
import { fetchImageModels, imageModelOption, type ImageModelOption } from '../../services/modelService';
import { resolveImageModel, DEFAULT_IMAGE_MODEL, clampDimension, clampSeed } from '../../engine/imageGeneration';
import { cancelNode } from '../../utils/runController';
import '../../styles/nodes.css';

// Prevent drag from blocking interactions
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

// Preset sizes
const SIZE_PRESETS = [
    { label: 'Square (1024x1024)', width: 1024, height: 1024 },
    { label: 'Landscape (1280x720)', width: 1280, height: 720 },
    { label: 'Portrait (720x1280)', width: 720, height: 1280 },
    { label: 'Wide (1920x1088)', width: 1920, height: 1088 },
];

export const ImageGenerationNode = memo(function ImageGenerationNode({
    data,
    id,
    selected
}: NodeProps<ImageGenerationNodeData>) {
    const updateNode = useFlareWorkflowStore((state) => state.updateNode);
    const removeNode = useFlareWorkflowStore((state) => state.removeNode);
    const { openHandleContextMenu } = useHandleContextMenu();
    const [showAdvanced, setShowAdvanced] = useState(false);

    const width = data.width ?? 1024;
    const height = data.height ?? 1024;
    const model = resolveImageModel(data.model);
    const hasInput = useFlareWorkflowStore((state) => state.edges.some((e) => e.target === id));
    const [models, setModels] = useState<ImageModelOption[]>([]);
    const { sizable, seedable } = imageModelOption(models, model);

    useEffect(() => {
        let active = true;
        fetchImageModels().then((list) => active && setModels(list));
        return () => {
            active = false;
        };
    }, []);

    const handleSizePreset = (preset: typeof SIZE_PRESETS[0]) => {
        updateNode(id, { width: preset.width, height: preset.height });
    };

    return (
        <div className={`flare-node image-generation-node ${data.status || 'idle'} ${selected ? 'selected' : ''}`}>
            <button className="node-close-btn" onClick={(e) => { e.stopPropagation(); removeNode(id); }} title="Remove node">
                <FiX size={14} />
            </button>
            <Handle
                type="target"
                position={Position.Left}
                id="input"
                className="node-handle"
                onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openHandleContextMenu(id, 'input', 'target', { x: e.clientX, y: e.clientY });
                }}
            />

            <div className="node-header image-header">
                <FiImage className="node-icon" />
                <span className="node-title">Generate Image</span>
            </div>

            <div className="node-content">
                {/* Prompt Input (if no connection) */}
                {!hasInput && (
                    <div className="node-section">
                        <label className="node-label">Prompt</label>
                        <textarea
                            placeholder="Describe the image to generate..."
                            className="node-textarea nodrag nowheel"
                            rows={3}
                            value={data.prompt ?? ''}
                            onMouseDown={stopPropagation}
                            onChange={(e) => updateNode(id, { prompt: e.target.value })}
                        />
                    </div>
                )}

                {/* Model Selection */}
                <div className="node-section">
                    <label className="node-label">Model</label>
                    <select
                        value={model}
                        onChange={(e) => updateNode(id, { model: e.target.value })}
                        onMouseDown={stopPropagation}
                        className="node-select"
                    >
                        {(models.some((m) => m.id === model) ? models.map((m) => m.id) : [...models.map((m) => m.id), model]).map((m) => (
                            <option key={m} value={m}>
                                {m}
                            </option>
                        ))}
                    </select>
                </div>

                {/* Size Presets */}
                {sizable ? (
                <div className="node-section">
                    <label className="node-label">Size</label>
                    <div className="size-presets">
                        {SIZE_PRESETS.map((preset) => (
                            <button
                                key={preset.label}
                                className={`size-preset-btn ${width === preset.width && height === preset.height ? 'selected' : ''}`}
                                onClick={() => handleSizePreset(preset)}
                                onMouseDown={stopPropagation}
                                title={preset.label}
                            >
                                {preset.width}x{preset.height}
                            </button>
                        ))}
                    </div>
                </div>
                ) : (
                    <p className="node-label">This model renders at a fixed size.</p>
                )}

                {/* Advanced Options */}
                {(sizable || seedable) && (
                <div className="node-section advanced-section">
                    <button
                        className="advanced-toggle"
                        onClick={() => setShowAdvanced(!showAdvanced)}
                        onMouseDown={stopPropagation}
                    >
                        {showAdvanced ? <FiChevronDown size={14} /> : <FiChevronRight size={14} />}
                        <span>⚙️ Advanced Options</span>
                    </button>

                    {showAdvanced && (
                        <div className="advanced-params">
                            {sizable && (
                            <div className="param-row size-inputs">
                                <div className="size-input-group">
                                    <label className="param-label">Width</label>
                                    <input
                                        type="number"
                                        min="64"
                                        max="2048"
                                        step="16"
                                        value={width}
                                        onChange={(e) => updateNode(id, { width: parseInt(e.target.value) || undefined })}
                                        onBlur={() => updateNode(id, { width: clampDimension(data.width) })}
                                        onMouseDown={stopPropagation}
                                        className="param-input"
                                    />
                                </div>
                                <div className="size-input-group">
                                    <label className="param-label">Height</label>
                                    <input
                                        type="number"
                                        min="64"
                                        max="2048"
                                        step="16"
                                        value={height}
                                        onChange={(e) => updateNode(id, { height: parseInt(e.target.value) || undefined })}
                                        onBlur={() => updateNode(id, { height: clampDimension(data.height) })}
                                        onMouseDown={stopPropagation}
                                        className="param-input"
                                    />
                                </div>
                            </div>
                            )}

                            {seedable && (
                            <div className="param-row">
                                <label className="param-label">🎲 Seed (optional)</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={data.seed ?? ''}
                                    placeholder="0 (default)"
                                    onChange={(e) => updateNode(id, { seed: e.target.value ? clampSeed(parseInt(e.target.value)) : null })}
                                    onMouseDown={stopPropagation}
                                    className="param-input"
                                />
                            </div>
                            )}
                        </div>
                    )}
                </div>
                )}

                {/* Image Preview */}
                {data.imageUrl && (
                    <div className="image-preview">
                        <img
                            src={data.imageUrl}
                            alt="Generated"
                            className="generated-image"
                            onMouseDown={stopPropagation}
                        />
                    </div>
                )}

                {/* Status Indicator */}
                {data.status === 'running' && (
                    <div className="node-status running">
                        ⏳ {model === DEFAULT_IMAGE_MODEL ? 'Generating image...' : 'Generating image (this can take minutes)...'}
                        <button type="button" onClick={() => cancelNode(id)} onMouseDown={stopPropagation}>
                            Cancel
                        </button>
                    </div>
                )}
            </div>

            {data.error && (
                <div className="node-error selectable nodrag nowheel">{data.error}</div>
            )}

            <Handle
                type="source"
                position={Position.Right}
                id="output"
                className="node-handle"
                onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openHandleContextMenu(id, 'output', 'source', { x: e.clientX, y: e.clientY });
                }}
            />
        </div>
    );
});
