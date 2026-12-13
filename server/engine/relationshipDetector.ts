import type {
  ColumnProfile,
  DatasetMeta,
  InferredColumnType,
  Relationship,
  RelationshipCardinality,
} from '../../src/types/analytics.ts';

export interface DatasetWithRows {
  meta: DatasetMeta;
  rows: Record<string, unknown>[];
}

function normalizeColToken(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function singularize(tableName: string): string {
  const lower = tableName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (lower.endsWith('ies')) return lower.slice(0, -3) + 'y';
  if (lower.endsWith('ses')) return lower.slice(0, -2);
  if (lower.endsWith('s') && lower.length > 3) return lower.slice(0, -1);
  return lower;
}

function computeNameSimilarity(
  tableA: string,
  colA: string,
  tableB: string,
  colB: string
): number {
  const normA = normalizeColToken(colA);
  const normB = normalizeColToken(colB);

  if (normA === normB) return 1.0;

  // Check pattern: tableA.id <-> tableB.<singularTableA>_id
  const singA = singularize(tableA);
  const singB = singularize(tableB);

  if ((normA === 'id' && (normB === `${singA}id` || normB === `${singA}ref` || normB === `${singA}key`)) ||
      (normB === 'id' && (normA === `${singB}id` || normA === `${singB}ref` || normA === `${singB}key`))) {
    return 0.92;
  }

  // Check shared stem with _id / _ref / _key / _code suffixes
  const stemA = colA.toLowerCase().replace(/(_id|_ref|_key|_code|_num)$/, '');
  const stemB = colB.toLowerCase().replace(/(_id|_ref|_key|_code|_num)$/, '');
  if (stemA.length >= 3 && stemA === stemB) {
    return 0.85;
  }

  // Token Jaccard similarity
  const tokensA = new Set(colA.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const tokensB = new Set(colB.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union > 0 ? Number((intersection / union).toFixed(2)) : 0;
}

function typesCompatible(t1: InferredColumnType, t2: InferredColumnType): boolean {
  if (t1 === t2) return true;
  const idLike = new Set<InferredColumnType>(['id', 'integer', 'string']);
  if (idLike.has(t1) && idLike.has(t2)) return true;
  const numeric = new Set<InferredColumnType>(['integer', 'float']);
  if (numeric.has(t1) && numeric.has(t2)) return true;
  return false;
}

function isKeyLikeColumn(col: ColumnProfile): boolean {
  const effectiveType = col.userCorrectedType ?? col.aiInferredType ?? col.originalType;
  if (effectiveType === 'boolean' || effectiveType === 'float' || effectiveType === 'date' || effectiveType === 'datetime') {
    return false;
  }
  return (
    col.isPrimaryKeyCandidate ||
    col.isForeignKeyCandidate ||
    /(^id$|_id$|_key$|_ref$|_code$|sku|email)/i.test(col.name)
  );
}

/**
 * Discovers statistically validated relationships across multiple datasets
 * by combining column naming heuristics, data type compatibility, key uniqueness,
 * and ACTUAL value overlap across records.
 */
export function discoverRelationships(
  projectId: string,
  datasets: DatasetWithRows[]
): Relationship[] {
  if (datasets.length < 2) return [];

  // Precompute distinct value sets per dataset & column
  const valueSets = new Map<string, Set<string>>();
  for (const ds of datasets) {
    for (const col of ds.meta.columns) {
      if (!isKeyLikeColumn(col)) continue;
      const s = new Set<string>();
      for (const row of ds.rows) {
        const val = row[col.name];
        if (val !== null && val !== undefined && String(val).trim() !== '') {
          s.add(String(val).trim());
        }
      }
      valueSets.set(`${ds.meta.id}::${col.name}`, s);
    }
  }

  const results: Relationship[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < datasets.length; i++) {
    for (let j = i + 1; j < datasets.length; j++) {
      const dsA = datasets[i];
      const dsB = datasets[j];

      for (const colA of dsA.meta.columns) {
        if (!isKeyLikeColumn(colA)) continue;
        const setA = valueSets.get(`${dsA.meta.id}::${colA.name}`);
        if (!setA || setA.size < 2) continue;

        for (const colB of dsB.meta.columns) {
          if (!isKeyLikeColumn(colB)) continue;
          const setB = valueSets.get(`${dsB.meta.id}::${colB.name}`);
          if (!setB || setB.size < 2) continue;

          const typeA = colA.userCorrectedType ?? colA.aiInferredType ?? colA.originalType;
          const typeB = colB.userCorrectedType ?? colB.aiInferredType ?? colB.originalType;
          const typeMatch = typesCompatible(typeA, typeB);
          if (!typeMatch) continue;

          // Calculate actual value overlap
          const smaller = setA.size <= setB.size ? setA : setB;
          const larger = setA.size <= setB.size ? setB : setA;
          const sampleMatches: string[] = [];
          let matchCount = 0;

          for (const val of smaller) {
            if (larger.has(val)) {
              matchCount++;
              if (sampleMatches.length < 5) sampleMatches.push(val);
            }
          }

          if (matchCount === 0) continue;

          const overlapPct = Number(((matchCount / smaller.size) * 100).toFixed(1));
          const nameSim = computeNameSimilarity(dsA.meta.tableName, colA.name, dsB.meta.tableName, colB.name);

          // Require actual value overlap >= 25% (or >= 15% with strong name similarity)
          if (overlapPct < 25 && !(overlapPct >= 15 && nameSim >= 0.8)) {
            continue;
          }

          // Determine parent (target PK) vs child (source FK)
          const singA = singularize(dsA.meta.tableName);
          const singB = singularize(dsB.meta.tableName);
          const aOwnsKey =
            colA.isPrimaryKeyCandidate ||
            normalizeColToken(colA.name) === `${singA}id` ||
            normalizeColToken(colA.name) === 'id';
          const bOwnsKey =
            colB.isPrimaryKeyCandidate ||
            normalizeColToken(colB.name) === `${singB}id` ||
            normalizeColToken(colB.name) === 'id';
          const aIsUnique = colA.isPrimaryKeyCandidate || colA.cardinalityRatio >= 0.97;
          const bIsUnique = colB.isPrimaryKeyCandidate || colB.cardinalityRatio >= 0.97;

          let sourceDs = dsA.meta;
          let sourceCol = colA;
          let targetDs = dsB.meta;
          let targetCol = colB;
          let sourceDistinct = setA.size;
          let targetDistinct = setB.size;
          let cardinality: RelationshipCardinality = 'many-to-many';

          if (aOwnsKey && !bOwnsKey) {
            // B references parent A
            sourceDs = dsB.meta;
            sourceCol = colB;
            targetDs = dsA.meta;
            targetCol = colA;
            sourceDistinct = setB.size;
            targetDistinct = setA.size;
            cardinality = bIsUnique ? 'one-to-one' : 'many-to-one';
          } else if (bOwnsKey && !aOwnsKey) {
            // A references parent B
            cardinality = aIsUnique ? 'one-to-one' : 'many-to-one';
          } else if (aIsUnique && bIsUnique) {
            cardinality = 'one-to-one';
          } else if (aIsUnique && !bIsUnique) {
            sourceDs = dsB.meta;
            sourceCol = colB;
            targetDs = dsA.meta;
            targetCol = colA;
            sourceDistinct = setB.size;
            targetDistinct = setA.size;
            cardinality = 'many-to-one';
          } else if (!aIsUnique && bIsUnique) {
            cardinality = 'many-to-one';
          } else {
            cardinality = 'many-to-many';
          }

          // Confidence combines real value overlap (55%), name similarity (30%), key structure (15%)
          const keyBonus = (aIsUnique || bIsUnique) ? 15 : 5;
          const confidence = Math.min(
            99,
            Math.round(overlapPct * 0.55 + nameSim * 30 + keyBonus)
          );

          if (confidence < 45) continue;

          const pairKey = `${sourceDs.id}.${sourceCol.name}->${targetDs.id}.${targetCol.name}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          const now = new Date().toISOString();
          results.push({
            id: `rel-${sourceDs.tableName}-${sourceCol.name}-${targetDs.tableName}-${targetCol.name}`,
            projectId,
            sourceDatasetId: sourceDs.id,
            sourceTable: sourceDs.tableName,
            sourceColumn: sourceCol.name,
            targetDatasetId: targetDs.id,
            targetTable: targetDs.tableName,
            targetColumn: targetCol.name,
            cardinality,
            confidence,
            status: 'suggested',
            origin: 'statistical',
            aiExplanation: `${sourceDs.tableName}.${sourceCol.name} references ${targetDs.tableName}.${targetCol.name} (${cardinality}) with ${overlapPct}% value overlap across ${matchCount} matching keys.`,
            evidence: {
              nameSimilarity: Math.round(nameSim * 100),
              overlapPct,
              matchingValuesCount: matchCount,
              sourceDistinctCount: sourceDistinct,
              targetDistinctCount: targetDistinct,
              sampleMatches,
              typeMatch,
            },
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }
  }

  return results.sort((a, b) => b.confidence - a.confidence);
}
