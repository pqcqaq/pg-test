import pg from 'pg';
import type { TableStats, IndexInfo } from '../types.js';

const { Pool } = pg;

export class DatabaseClient {
  private pool: pg.Pool;

  constructor(config: pg.PoolConfig) {
    this.pool = new Pool({
      ...config,
      // 连接保活配置（防止远程连接超时）
      connectionTimeoutMillis: 60000, // 连接超时 60 秒
      idleTimeoutMillis: 300000, // 空闲连接保持 5 分钟
      keepAlive: true, // 启用 TCP keepalive
      keepAliveInitialDelayMillis: 10000, // keepalive 初始延迟 10 秒
      statement_timeout: 600000, // 语句超时 10 分钟
    });
    
    // 错误处理
    this.pool.on('error', (err) => {
      console.error('数据库连接池错误:', err);
    });
  }

  async query(text: string, params?: any[], retries = 3): Promise<pg.QueryResult> {
    let lastError: Error | null = null;
    
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const client = await this.pool.connect();
        try {
          return await client.query(text, params);
        } finally {
          client.release();
        }
      } catch (error: any) {
        lastError = error;
        
        // 如果是连接错误，等待后重试
        if (error.code === 'ECONNRESET' || error.code === '57P01' || 
            error.message?.includes('Connection terminated')) {
          if (attempt < retries - 1) {
            const delay = Math.min(1000 * Math.pow(2, attempt), 5000);
            console.log(`连接错误，${delay}ms 后重试 (${attempt + 1}/${retries})...`);
            await new Promise(resolve => setTimeout(resolve, delay));
            continue;
          }
        }
        
        // 其他错误直接抛出
        throw error;
      }
    }
    
    throw lastError || new Error('Query failed after retries');
  }

  // 获取一个连接供调用者复用（记得手动release）
  async getClient(): Promise<pg.PoolClient> {
    return await this.pool.connect();
  }

  async transaction<T>(executor: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await executor(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async getTableStats(tableName: string): Promise<TableStats> {
    const query = `
      SELECT 
        schemaname,
        relname as tablename,
        pg_size_pretty(pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) AS total_size,
        pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) AS total_size_bytes,
        pg_size_pretty(pg_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) AS table_size,
        pg_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) AS table_size_bytes,
        pg_size_pretty(pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) - pg_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) AS indexes_size,
        (pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) - pg_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) AS indexes_size_bytes,
        n_live_tup,
        n_dead_tup,
        CASE 
          WHEN n_live_tup > 0 
          THEN ROUND(n_dead_tup::numeric / n_live_tup::numeric, 4) 
          ELSE 0 
        END AS bloat_ratio
      FROM pg_stat_user_tables
      WHERE relname = $1
    `;

    const result = await this.query(query, [tableName]);
    const row = result.rows[0];

    return {
      tableName: row.tablename,
      tableSize: row.table_size,
      tableSizeBytes: parseInt(row.table_size_bytes),
      indexesSize: row.indexes_size,
      indexesSizeBytes: parseInt(row.indexes_size_bytes),
      totalSize: row.total_size,
      totalSizeBytes: parseInt(row.total_size_bytes),
      deadTuples: parseInt(row.n_dead_tup),
      liveTuples: parseInt(row.n_live_tup),
      bloatRatio: parseFloat(row.bloat_ratio),
    };
  }

  async getIndexStats(tableName: string): Promise<IndexInfo[]> {
    const query = `
      SELECT
        i.indexname as index_name,
        i.tablename as table_name,
        pg_size_pretty(pg_relation_size(quote_ident(i.schemaname)||'.'||quote_ident(i.indexname))) as index_size,
        pg_relation_size(quote_ident(i.schemaname)||'.'||quote_ident(i.indexname)) as index_size_bytes
      FROM pg_indexes i
      WHERE i.tablename = $1
      ORDER BY pg_relation_size(quote_ident(i.schemaname)||'.'||quote_ident(i.indexname)) DESC
    `;

    const result = await this.query(query, [tableName]);
    return result.rows.map((row) => ({
      indexName: row.index_name,
      tableName: row.table_name,
      indexSize: row.index_size,
      indexSizeBytes: parseInt(row.index_size_bytes),
    }));
  }

  async getCacheHitRatio(): Promise<number> {
    const query = `
      SELECT 
        ROUND(
          sum(blks_hit) / NULLIF(sum(blks_hit) + sum(blks_read), 0) * 100, 
          2
        ) as cache_hit_ratio
      FROM pg_stat_database
      WHERE datname = current_database()
    `;

    const result = await this.query(query);
    return parseFloat(result.rows[0].cache_hit_ratio) || 0;
  }

  async resetStats(): Promise<void> {
    await this.query('SELECT pg_stat_reset()');
  }

  async clearCache(): Promise<void> {
    // 注意：这需要 superuser 权限
    try {
      await this.query('DISCARD ALL');
      // 如果有权限，可以尝试清空系统缓存
      await this.query('SELECT pg_stat_reset_shared(\'bgwriter\')');
    } catch {
      console.warn('警告: 无法完全清空缓存，可能需要 superuser 权限');
    }
  }

  async vacuum(tableName: string, full: boolean = false): Promise<number> {
    const start = Date.now();
    const cmd = full ? `VACUUM FULL ${tableName}` : `VACUUM ${tableName}`;
    await this.query(cmd);
    return Date.now() - start;
  }

  async analyze(tableName: string): Promise<void> {
    await this.query(`ANALYZE ${tableName}`);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}