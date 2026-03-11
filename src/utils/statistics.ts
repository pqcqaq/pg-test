import type { PerformanceMetrics } from '../types.js';

export class Statistics {
  static calculatePercentile(values: number[], percentile: number): number {
    const sorted = values.slice().sort((a, b) => a - b);
    const index = Math.ceil((percentile / 100) * sorted.length) - 1;
    return sorted[index];
  }

  static calculateMetrics(queryTimes: number[], cacheHitRatio: number): PerformanceMetrics {
    const sum = queryTimes.reduce((a, b) => a + b, 0);
    const avg = sum / queryTimes.length;

    return {
      avgQueryTime: Math.round(avg * 100) / 100,
      minQueryTime: Math.min(...queryTimes),
      maxQueryTime: Math.max(...queryTimes),
      p50: this.calculatePercentile(queryTimes, 50),
      p95: this.calculatePercentile(queryTimes, 95),
      p99: this.calculatePercentile(queryTimes, 99),
      totalQueries: queryTimes.length,
      cacheHitRatio: Math.round(cacheHitRatio * 100) / 100,
    };
  }

  static formatDuration(ms: number): string {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(2)}s`;
    return `${(ms / 60000).toFixed(2)}min`;
  }

  static formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)}KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)}MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`;
  }

  static formatNumber(num: number): string {
    return num.toLocaleString('en-US');
  }

  static calculateThroughput(count: number, durationMs: number): number {
    return Math.round((count / durationMs) * 1000);
  }
}