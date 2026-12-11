import {
  SCHEMA_VERSION,
  type DesignNode,
  type DesignNodeType,
  type Web2FigmaDocument,
} from './types/design.js';
import { isSafeZipPath, stripDangerousKeys } from './sanitize.js';

export interface ValidationIssue {
  path: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  sanitized?: Web2FigmaDocument;
}

const VALID_NODE_TYPES = new Set<DesignNodeType>([
  'FRAME',
  'TEXT',
  'IMAGE',
  'VECTOR',
  'GROUP',
  'RECTANGLE',
  'ELLIPSE',
  'LINE',
]);

const MAX_VALIDATION_NODES = 40000;
const MAX_VALIDATION_DEPTH = 64;

function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function isObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function validateNode(
  node: unknown,
  path: string,
  depth: number,
  counter: { count: number },
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
): void {
  counter.count += 1;
  if (counter.count > MAX_VALIDATION_NODES) {
    if (counter.count === MAX_VALIDATION_NODES + 1) {
      errors.push({
        path,
        message: `Document exceeds maximum allowed node count (${MAX_VALIDATION_NODES}).`,
        severity: 'error',
      });
    }
    return;
  }

  if (depth > MAX_VALIDATION_DEPTH) {
    errors.push({
      path,
      message: `Node nesting exceeds maximum allowed depth (${MAX_VALIDATION_DEPTH}).`,
      severity: 'error',
    });
    return;
  }

  if (!isObject(node)) {
    errors.push({ path, message: 'Node must be an object.', severity: 'error' });
    return;
  }

  if (typeof node.id !== 'string' || node.id.length === 0) {
    errors.push({ path: `${path}.id`, message: 'Node id must be a non-empty string.', severity: 'error' });
  }

  if (typeof node.type !== 'string' || !VALID_NODE_TYPES.has(node.type as DesignNodeType)) {
    errors.push({
      path: `${path}.type`,
      message: `Unsupported node type: ${String(node.type)}.`,
      severity: 'error',
    });
  }

  if (typeof node.name !== 'string') {
    errors.push({ path: `${path}.name`, message: 'Node name must be a string.', severity: 'error' });
  }

  for (const field of ['x', 'y', 'width', 'height'] as const) {
    if (!isFiniteNumber(node[field])) {
      errors.push({
        path: `${path}.${field}`,
        message: `Node ${field} must be a finite number.`,
        severity: 'error',
      });
    }
  }

  if (isFiniteNumber(node.width) && node.width < 0) {
    errors.push({ path: `${path}.width`, message: 'Node width cannot be negative.', severity: 'error' });
  }
  if (isFiniteNumber(node.height) && node.height < 0) {
    errors.push({ path: `${path}.height`, message: 'Node height cannot be negative.', severity: 'error' });
  }

  if (!Array.isArray(node.fills)) {
    errors.push({ path: `${path}.fills`, message: 'Node fills must be an array.', severity: 'error' });
  }
  if (!Array.isArray(node.strokes)) {
    errors.push({ path: `${path}.strokes`, message: 'Node strokes must be an array.', severity: 'error' });
  }
  if (!Array.isArray(node.effects)) {
    errors.push({ path: `${path}.effects`, message: 'Node effects must be an array.', severity: 'error' });
  }

  if (node.type === 'TEXT' && typeof node.text !== 'string') {
    warnings.push({
      path: `${path}.text`,
      message: 'TEXT node is missing string text content.',
      severity: 'warning',
    });
  }

  if (!Array.isArray(node.children)) {
    errors.push({ path: `${path}.children`, message: 'Node children must be an array.', severity: 'error' });
    return;
  }

  for (let i = 0; i < node.children.length; i++) {
    validateNode(node.children[i], `${path}.children[${i}]`, depth + 1, counter, errors, warnings);
  }
}

/**
 * Validates and sanitizes an untrusted Web2Figma Design JSON payload.
 */
export function validateWeb2FigmaDocument(rawInput: unknown): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isObject(rawInput)) {
    return {
      valid: false,
      errors: [{ path: '$', message: 'Design JSON root must be an object.', severity: 'error' }],
      warnings,
    };
  }

  const input = stripDangerousKeys(rawInput);

  if (typeof input.schemaVersion !== 'string' || !input.schemaVersion.trim()) {
    errors.push({
      path: '$.schemaVersion',
      message: 'Missing required schemaVersion string.',
      severity: 'error',
    });
  } else {
    const major = input.schemaVersion.split('.')[0];
    const expectedMajor = SCHEMA_VERSION.split('.')[0];
    if (major !== expectedMajor) {
      errors.push({
        path: '$.schemaVersion',
        message: `Incompatible schema major version "${input.schemaVersion}". Expected ${expectedMajor}.x.`,
        severity: 'error',
      });
    } else if (input.schemaVersion !== SCHEMA_VERSION) {
      warnings.push({
        path: '$.schemaVersion',
        message: `Document schemaVersion "${input.schemaVersion}" differs from current "${SCHEMA_VERSION}".`,
        severity: 'warning',
      });
    }
  }

  if (!isObject(input.metadata)) {
    errors.push({ path: '$.metadata', message: 'Missing metadata object.', severity: 'error' });
  } else {
    if (typeof input.metadata.title !== 'string') {
      errors.push({ path: '$.metadata.title', message: 'metadata.title must be a string.', severity: 'error' });
    }
    if (!isFiniteNumber(input.metadata.pageWidth) || !isFiniteNumber(input.metadata.pageHeight)) {
      errors.push({
        path: '$.metadata.pageWidth',
        message: 'metadata.pageWidth and metadata.pageHeight must be finite numbers.',
        severity: 'error',
      });
    }
  }

  if (!isObject(input.assets)) {
    errors.push({ path: '$.assets', message: 'assets must be a record object.', severity: 'error' });
  } else {
    for (const [assetId, asset] of Object.entries(input.assets)) {
      if (!isObject(asset)) {
        errors.push({ path: `$.assets.${assetId}`, message: 'Asset entry must be an object.', severity: 'error' });
        continue;
      }
      if (typeof asset.zipPath === 'string' && !isSafeZipPath(asset.zipPath)) {
        errors.push({
          path: `$.assets.${assetId}.zipPath`,
          message: `Unsafe asset zipPath detected: "${asset.zipPath}".`,
          severity: 'error',
        });
      }
    }
  }

  const counter = { count: 0 };
  validateNode(input.root, '$.root', 0, counter, errors, warnings);

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  return {
    valid: true,
    errors,
    warnings,
    sanitized: input as unknown as Web2FigmaDocument,
  };
}

/**
 * Counts nodes recursively for quick preview & sanity checks.
 */
export function countDesignNodes(root: DesignNode): number {
  let total = 1;
  for (const child of root.children) {
    total += countDesignNodes(child);
  }
  return total;
}
