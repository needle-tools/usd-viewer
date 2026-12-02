import { BufferAttribute, BufferGeometry, Curve, Vector3 } from 'three';
import { calcBasisFunctions, findSpan } from 'three/addons/curves/NURBSUtils.js';

const flat = values => ArrayBuffer.isView(values) ? values : (values || []).flat();
function pointCoordinates(data) {
    const points = flat(data.points);
    if (points.length % 3 || points.some(value => !Number.isFinite(value))) {
        throw new Error('USD point coordinates must contain finite triples');
    }
    return points;
}
const defaultColor = [0.7, 0.7, 0.7];

export function strokePrimvarReader(data, name, size, defaultValue) {
    const entry = data.primvars?.[name];
    if (!entry) return (_sample, fallback = defaultValue) => fallback;
    const values = flat(entry.values);
    const indices = entry.indices || [];
    const offsetFor = index => (indices.length ? indices[index] : index) * size;
    return (sample, fallback = defaultValue) => {
        const index = entry.interpolation === 'constant' ? 0
            : entry.interpolation === 'uniform' ? sample.curve || 0
                : entry.interpolation === 'varying' ? sample.varyingIndex : sample.pointIndex;
        if (index !== undefined) {
            const offset = offsetFor(index);
            return Array.from({ length: size }, (_, component) => values[offset + component] ?? fallback[component]);
        }
        const weights = entry.interpolation === 'varying' ? sample.varying : sample.weights;
        const result = new Array(size).fill(0);
        for (const [index, weight] of weights || []) {
            const offset = offsetFor(index);
            for (let component = 0; component < size; component++) {
                result[component] += (values[offset + component] ?? fallback[component]) * weight;
            }
        }
        return result;
    };
}

function cubicWeights(basis, t) {
    const u = 1 - t, t2 = t * t, t3 = t2 * t;
    switch (basis) {
        case 'bezier': return [u * u * u, 3 * t * u * u, 3 * t2 * u, t3];
        case 'bspline': return [u * u * u / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6];
        case 'catmullRom': return [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2];
        default: throw new Error(`Unsupported USD curve basis '${basis}'`);
    }
}

export function sampleStrokeCurves(data, subdivisions = 16) {
    const points = pointCoordinates(data);
    const width = strokePrimvarReader(data, 'widths', 1, [1]);
    const color = strokePrimvarReader(data, 'displayColor', 3, defaultColor);
    const opacity = strokePrimvarReader(data, 'displayOpacity', 1, [1]);
    const uv = data.primvars?.st && strokePrimvarReader(data, 'st', 2, [0, 0]);
    const curves = [];
    let offset = 0, varyingOffset = 0, knotOffset = 0;
    const invisible = new Set(data.invisibleCurves || []);
    for (let curve = 0; curve < (data.counts?.length || 0); curve++) {
        const count = data.counts[curve];
        const pointIndex = index => data.indices?.length ? data.indices[offset + index] : offset + index;
        const closed = data.wrap === 'periodic';
        const samples = [];
        const add = (weights, varying, point, varyingIndex) => {
            const position = new Vector3();
            if (varyingIndex !== undefined) {
                if (!Number.isInteger(point) || point < 0 || point * 3 + 2 >= points.length) {
                    throw new Error('USD curve index exceeds its point array');
                }
                position.fromArray(points, point * 3);
            } else {
                for (const [index, weight] of weights) {
                    if (index < 0 || index * 3 + 2 >= points.length) throw new Error('USD curve index exceeds its point array');
                    position.x += points[index * 3] * weight;
                    position.y += points[index * 3 + 1] * weight;
                    position.z += points[index * 3 + 2] * weight;
                }
            }
            const sample = { curve, position, weights, varying, pointIndex: point, varyingIndex };
            sample.width = Math.max(0, width(sample)[0]);
            sample.color = color(sample);
            sample.opacity = opacity(sample)[0];
            if (uv) sample.uv = uv(sample);
            samples.push(sample);
        };
        if (data.type === 'linear' && data.wrap === 'nonperiodic') {
            if (count < 2) throw new Error('USD curve vertex count does not match its basis');
            for (let point = 0; point < count; point++) {
                add(undefined, undefined, pointIndex(point), varyingOffset + point);
            }
            varyingOffset += count;
        } else if (data.type === 'nurbs') {
            const order = data.order?.[curve], degree = order - 1;
            const knots = (data.knots || []).slice(knotOffset, knotOffset + count + order);
            knotOffset += count + order;
            if (!(order >= 2 && count >= order && knots.length === count + order) || knots.some((v, i) => i && v < knots[i - 1])) {
                throw new Error('USD NURBS curve has invalid order or knots');
            }
            const range = data.ranges?.[curve] || [knots[degree], knots[count]];
            const min = Math.max(range[0], knots[degree]), max = Math.min(range[1], knots[count]);
            if (!(max > min)) throw new Error('USD NURBS curve has an empty parameter range');
            const spans = [...new Set([min, ...knots.filter(k => k > min && k < max), max])];
            for (let spanIndex = 0; spanIndex < spans.length - 1; spanIndex++) {
                for (let step = spanIndex ? 1 : 0; step <= subdivisions; step++) {
                    const u = spans[spanIndex] + (spans[spanIndex + 1] - spans[spanIndex]) * step / subdivisions;
                    const span = findSpan(degree, u, knots);
                    const basis = calcBasisFunctions(span, u, degree, knots);
                    const weights = basis.map((weight, j) => {
                        const index = pointIndex(span - degree + j);
                        return [index, weight * (data.weights?.[index] ?? 1)];
                    });
                    const sum = weights.reduce((total, [, weight]) => total + weight, 0);
                    if (!Number.isFinite(sum) || Math.abs(sum) < 1e-12) throw new Error('USD NURBS curve has invalid rational weights');
                    weights.forEach(pair => pair[1] /= sum);
                    const t = (u - min) / (max - min);
                    add(weights, [[varyingOffset, 1 - t], [varyingOffset + 1, t]]);
                }
            }
            varyingOffset += 2;
        } else {
            const cubic = data.type === 'cubic';
            const pinned = cubic && data.wrap === 'pinned' && (data.basis === 'bspline' || data.basis === 'catmullRom');
            const stride = cubic && data.basis === 'bezier' ? 3 : data.wrap === 'segmented' ? 2 : 1;
            const segmentCount = cubic ? (closed ? count / stride : (count + (pinned ? 2 : 0) - 4) / stride + 1)
                : data.wrap === 'segmented' ? count / 2 : closed ? count : count - 1;
            if (!Number.isInteger(segmentCount) || segmentCount < 1) throw new Error('USD curve vertex count does not match its basis');
            for (let segment = 0; segment < segmentCount; segment++) {
                const steps = cubic ? subdivisions : 1;
                for (let step = segment && data.wrap !== 'segmented' ? 1 : 0; step <= steps; step++) {
                    const t = step / steps;
                    const basis = cubic ? cubicWeights(data.basis, t) : [1 - t, t];
                    const weights = [];
                    for (const [j, weight] of basis.entries()) {
                        const index = segment * stride + j - (pinned ? 1 : 0);
                        if (pinned && (index < 0 || index === count)) {
                            // USD extrapolates a phantom point beyond each pinned endpoint.
                            const end = index < 0 ? 0 : count - 1;
                            const neighbor = index < 0 ? 1 : count - 2;
                            weights.push([pointIndex(end), 2 * weight], [pointIndex(neighbor), -weight]);
                        } else {
                            weights.push([pointIndex(index % count), weight]);
                        }
                    }
                    const varying = [[varyingOffset + segment, 1 - t], [varyingOffset + ((segment + 1) % (closed ? segmentCount : segmentCount + 1)), t]];
                    add(weights, varying);
                }
                if (data.wrap === 'segmented') {
                    if (!invisible.has(curve)) curves.push({ samples: samples.splice(0), closed: false });
                }
            }
            varyingOffset += closed ? segmentCount : segmentCount + 1;
        }
        if (!invisible.has(curve) && samples.length) curves.push({ samples, closed });
        offset += count;
    }
    return curves;
}

class SampledCurve extends Curve {
    tangentStart = new Vector3();

    constructor(samples) { super(); this.samples = samples; }
    getPoint(t, target = new Vector3()) {
        const scaled = Math.min(1, Math.max(0, t)) * (this.samples.length - 1);
        const index = Math.min(Math.floor(scaled), this.samples.length - 2);
        return target.copy(this.samples[index].position).lerp(this.samples[index + 1].position, scaled - index);
    }
    getPointAt(t, target) { return this.getPoint(t, target); }
    getTangentAt(t, target = new Vector3()) {
        // Use the same centered difference as Curve.getTangent with reusable vectors.
        this.getPoint(t - 0.0001, this.tangentStart);
        return this.getPoint(t + 0.0001, target).sub(this.tangentStart).normalize();
    }
}

const radialSegments = 8;
const ringSize = radialSegments + 1;
const ring = Array.from({ length: ringSize }, (_, side) => {
    const angle = side / radialSegments * Math.PI * 2;
    return [-Math.cos(angle), Math.sin(angle)];
});
const curveLayouts = new WeakMap();

export function buildStrokeCurveGeometry(data, previous) {
    const curves = sampleStrokeCurves(data, Math.max(4, Math.min(128, data.subdivisions || 16)));
    if (!curves.length) return new BufferGeometry();
    const rings = curves.reduce((total, curve) => total + curve.samples.length, 0);
    const vertices = rings * ringSize;
    const indexCount = (rings - curves.length) * radialSegments * 6;
    const reusable = previous?.attributes.position?.count === vertices && previous.index?.count === indexCount;
    const geometry = reusable ? previous : new BufferGeometry();
    if (!reusable) {
        for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['strokeOpacity', 1]]) {
            geometry.setAttribute(name, new BufferAttribute(new Float32Array(vertices * size), size));
        }
        geometry.setAttribute('primvars:displayColor', geometry.attributes.color);
        const IndexArray = vertices > 65535 ? Uint32Array : Uint16Array;
        geometry.setIndex(new BufferAttribute(new IndexArray(indexCount), 1));
    }
    const {position, normal, color, uv, strokeOpacity} = geometry.attributes;
    const indices = geometry.index.array;
    const layout = curves.map(curve => curve.samples.length);
    const precedingLayout = curveLayouts.get(geometry);
    const refreshIndices = !precedingLayout || precedingLayout.length !== layout.length ||
        layout.some((length, i) => length !== precedingLayout[i]);
    curveLayouts.set(geometry, layout);

    // Positions and widths commonly animate while the groom's UVs, colors and
    // opacity stay fixed. Only send the other attributes when their data changes.
    let colorChanged = false, opacityChanged = false, uvChanged = false;
    const direction = new Vector3();
    let vertex = 0, index = 0;
    for (const { samples, closed } of curves) {
        const segments = samples.length - 1;
        const frames = new SampledCurve(samples).computeFrenetFrames(segments, closed);
        for (let row = 0; row <= segments; row++) {
            const frame = closed && row === segments ? 0 : row;
            const n = frames.normals[frame], b = frames.binormals[frame];
            const sample = samples[row];
            const radius = sample.width / 2;
            const [r, g, bColor] = sample.color;
            const u = sample.uv?.[0] ?? row / segments;
            const v = sample.uv?.[1];
            const writeColor = !reusable || color.getX(vertex) !== Math.fround(r) ||
                color.getY(vertex) !== Math.fround(g) || color.getZ(vertex) !== Math.fround(bColor);
            const writeOpacity = !reusable || strokeOpacity.getX(vertex) !== Math.fround(sample.opacity);
            const writeUv = !reusable || uv.getX(vertex) !== Math.fround(u) ||
                uv.getY(vertex) !== Math.fround(v ?? 0) || uv.getY(vertex + radialSegments) !== Math.fround(v ?? 1);
            colorChanged ||= writeColor;
            opacityChanged ||= writeOpacity;
            uvChanged ||= writeUv;
            for (let side = 0; side < ringSize; side++, vertex++) {
                const [cos, sin] = ring[side];
                direction.copy(n).multiplyScalar(cos).addScaledVector(b, sin).normalize();
                normal.setXYZ(vertex, direction.x, direction.y, direction.z);
                position.setXYZ(vertex, sample.position.x + direction.x * radius,
                    sample.position.y + direction.y * radius, sample.position.z + direction.z * radius);
                if (writeColor) color.setXYZ(vertex, r, g, bColor);
                if (writeOpacity) strokeOpacity.setX(vertex, sample.opacity);
                if (writeUv) uv.setXY(vertex, u, v ?? side / radialSegments);
                if (!refreshIndices || row === 0 || side === radialSegments) continue;
                const upper = vertex - ringSize;
                indices[index++] = upper;
                indices[index++] = vertex;
                indices[index++] = upper + 1;
                indices[index++] = vertex;
                indices[index++] = vertex + 1;
                indices[index++] = upper + 1;
            }
        }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
    if (colorChanged) color.needsUpdate = true;
    if (opacityChanged) strokeOpacity.needsUpdate = true;
    if (uvChanged) uv.needsUpdate = true;
    if (refreshIndices) geometry.index.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometry.userData.usdCurveSamples = curves.map(curve => curve.samples.map(sample => sample.position.toArray()));
    return geometry;
}

export function pointStrokeSamples(data) {
    const points = pointCoordinates(data);
    const width = strokePrimvarReader(data, 'widths', 1, [1]);
    const color = strokePrimvarReader(data, 'displayColor', 3, defaultColor);
    const opacity = strokePrimvarReader(data, 'displayOpacity', 1, [1]);
    return Array.from({ length: points.length / 3 }, (_, index) => {
        const sample = { curve: 0, weights: [[index, 1]], varying: [[index, 1]] };
        const offset = index * 3;
        return { position: [points[offset], points[offset + 1], points[offset + 2]],
            width: Math.max(0, width(sample)[0]), color: color(sample), opacity: opacity(sample)[0] };
    });
}
