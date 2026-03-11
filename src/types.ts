export interface TestResult {
  testName: string;
  duration: number;
  rowsAffected?: number;
  throughput?: number;
  details?: Record<string, any>;
}

export interface TableStats {
  tableName: string;
  tableSize: string;
  tableSizeBytes: number;
  indexesSize: string;
  indexesSizeBytes: number;
  totalSize: string;
  totalSizeBytes: number;
  deadTuples: number;
  liveTuples: number;
  bloatRatio: number;
}

export interface IndexInfo {
  indexName: string;
  indexSize: string;
  indexSizeBytes: number;
  tableName: string;
}

export interface PerformanceMetrics {
  avgQueryTime: number;
  minQueryTime: number;
  maxQueryTime: number;
  p50: number;
  p95: number;
  p99: number;
  totalQueries: number;
  cacheHitRatio: number;
}