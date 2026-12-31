/**
 * Image Generation Node
 * 
 * Visual node for generating images as a relay media job
 */

import { memo, useEffect, useState } from 'react';
import type { NodeProps } from 'reactflow';
import { FiImage, FiChevronDown, FiChevronRight, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { FlareHandle } from './FlareHandle';
import type { ImageGenerationNodeData } from '../../types/nodes';
import {
    fetchImageModels,
    imageModelOption,
    type ImageModelOption,
    type ImageParam,
} from '../../services/modelService';
import {
    resolveImageModel,
    DEFAULT_IMAGE_MODEL,
    clampDimension,
    clampSeed,
    imageCount,
    imageFileName,
} from '../../engine/imageGeneration';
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

/** One parameter of the image model, as the relay describes it. */
function ParamField({ param, value, onChange }: {
    param: ImageParam;
    value: string | number | boolean | undefined;
    onChange: (value: string | number | boolean | undefined) => void;
}) {
    const label = param.name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    const fallback = param.default === undefined ? 'Default' : `Default: ${param.default}`;

    if (param.type === 'boolean') {
        return (
            <label className="checkbox-label">
                <input
                    type="checkbox"
                    checked={Boolean(value ?? param.default)}
                    onChange={(e) => onChange(e.target.checked)}
                />
                <span>{label}</span>
            </label>
        );
    }

    return (
        <label className="param-row">
            <span className="param-label">{label}</span>
            {param.options ? (
                <select className="node-select" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
                    <option value="">{fallback}</option>
                    {param.options.map((option) => (
                        <option key={option} value={option}>{option}</option>
                    ))}
                </select>
            ) : (
                <input
                    className="param-input"
                    type={param.type === 'string' ? 'text' : 'number'}
                    min={param.min}
                    max={param.max}
                    step={param.type === 'integer' ? 1 : 'any'}
                    placeholder={fallback}
                    value={String(value ?? '')}
                    onChange={(e) => {
                        const text = e.target.value;
                        if (param.type === 'string') onChange(text);
                        else onChange(text === '' || !Number.isFinite(Number(text)) ? undefined : Number(text));
                    }}
                />
            )}
        </label>
    );
}

export const ImageGenerationNode = memo(function ImageGenerationNode({
    data,
    id,
    selected
}: NodeProps<ImageGenerationNodeData>) {
    const updateNode = useFlareWorkflowStore((state) => state.updateNode);
    const removeNode = useFlareWorkflowStore((state) => state.removeNode);
    const [showAdvanced, setShowAdvanced] = useState(false);

    const width = data.width ?? 1024;
    const height = data.height ?? 1024;
    const model = resolveImageModel(data.model);
    const hasInput = useFlareWorkflowStore((state) => state.edges.some((e) => e.target === id));
    const [models, setModels] = useState<ImageModelOption[]>([]);
    const { sizable, seedable, extras = [] } = imageModelOption(models, model);
    const setParam = (name: string, value: string | number | boolean | undefined) => {
        const params = { ...data.params };
        if (value === undefined || value === '') delete params[name];
        else params[name] = value;
        updateNode(id, { params: Object.keys(params).length ? params : undefined });
    };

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
            <FlareHandle nodeId={id} id="input" type="target" label="Connect a prompt to this image" />

            <div className="node-header">
                <FiImage className="node-icon" />
                <span className="node-title">Image</span>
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
                    <label className="node-label" htmlFor={`${id}-model`}>Model</label>
                    <select
                        id={`${id}-model`}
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

                <div className="node-section">
                    <span className="node-label">Images per run</span>
                    <div className="count-presets nodrag" role="group" aria-label="Images per run">
                        {[1, 2, 3, 4].map((n) => (
                            <button
                                key={n}
                                type="button"
                                className="count-btn"
                                aria-pressed={imageCount(data.count) === n}
                                onClick={() => updateNode(id, { count: n === 1 ? undefined : n })}
                                onMouseDown={stopPropagation}
                            >
                                {n}
                            </button>
                        ))}
                    </div>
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
                {(sizable || seedable || extras.length > 0) && (
                <div className="node-section advanced-section">
                    <button
                        className="advanced-toggle"
                        onClick={() => setShowAdvanced(!showAdvanced)}
                        onMouseDown={stopPropagation}
                    >
                        {showAdvanced ? <FiChevronDown size={14} /> : <FiChevronRight size={14} />}
                        <span>Advanced Options</span>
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
                                        value={'width' in data ? (data.width ?? '') : width}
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
                                        value={'height' in data ? (data.height ?? '') : height}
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
                                <label className="param-label">Seed (optional)</label>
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

                            {extras.map((param) => (
                                <ParamField
                                    key={param.name}
                                    param={param}
                                    value={data.params?.[param.name]}
                                    onChange={(value) => setParam(param.name, value)}
                                />
                            ))}
                        </div>
                    )}
                </div>
                )}

                {/* Image Preview */}
                {data.imageUrl && (
                    <div className="image-preview">
                        {(data.imageUrls ?? [data.imageUrl]).map((url, i) => (
                            <figure key={url} className="generated-figure">
                                <img src={url} alt="Generated" className="generated-image" onMouseDown={stopPropagation} />
                                <a className="download-link nodrag" href={url} download={imageFileName(url, i)}>
                                    Download
                                </a>
                            </figure>
                        ))}
                    </div>
                )}

                {/* Status Indicator */}
                {data.status === 'running' && (
                    <div className="node-status running">
                        {model === DEFAULT_IMAGE_MODEL ? 'Generating image...' : 'Generating image (this can take minutes)...'}
                        <button type="button" onClick={() => cancelNode(id)} onMouseDown={stopPropagation}>
                            Cancel
                        </button>
                    </div>
                )}
            </div>

            {data.error && (
                <div className="node-error selectable nodrag nowheel">{data.error}</div>
            )}

            <FlareHandle nodeId={id} id="output" type="source" label="Connect the image to an output" />
        </div>
    );
});
