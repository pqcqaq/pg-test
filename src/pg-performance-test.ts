import { DatabaseClient } from './utils/db.js';
import { Statistics } from './utils/statistics.js';
import { dbConfig, testConfig } from './config.js';
import type { TestResult, TableStats, PerformanceMetrics } from './types.js';

const TABLE_NAME = 'perf_test_users';

class PostgreSQLPerformanceTest {
  private db: DatabaseClient;
  private results: TestResult[] = [];
  private statsBeforeUpdate: TableStats | null = null;
  private statsAfterUpdate: TableStats | null = null;
  private readonly CONCURRENT_LIMIT = testConfig.concurrentLimit || 10; // 并发限制

  constructor() {
    this.db = new DatabaseClient(dbConfig);
  }

  // 并发控制辅助函数
  private async runConcurrent<T>(
    tasks: (() => Promise<T>)[],
    limit: number = this.CONCURRENT_LIMIT
  ): Promise<T[]> {
    const results: T[] = [];
    const executing: Promise<void>[] = [];

    for (const task of tasks) {
      const p = task().then((result) => {
        results.push(result);
        executing.splice(executing.indexOf(p), 1);
      });

      executing.push(p);

      if (executing.length >= limit) {
        await Promise.race(executing);
      }
    }

    await Promise.all(executing);
    return results;
  }

  private log(message: string, color: 'green' | 'blue' | 'yellow' | 'red' = 'blue') {
    const colors = {
      green: '\x1b[32m',
      blue: '\x1b[34m',
      yellow: '\x1b[33m',
      red: '\x1b[31m',
      reset: '\x1b[0m',
    };
    console.log(`${colors[color]}${message}${colors.reset}`);
  }

  private async time<T>(name: string, fn: () => Promise<T>): Promise<{ result: T; duration: number }> {
    this.log(`\n开始: ${name}`, 'yellow');
    const start = Date.now();
    const result = await fn();
    const duration = Date.now() - start;
    this.log(`完成: ${name} (耗时: ${Statistics.formatDuration(duration)})`, 'green');
    return { result, duration };
  }

  // 1. 创建表和索引
  async createTableWithIndexes(): Promise<void> {
    const { duration } = await this.time('创建测试表和索引', async () => {
      // 删除旧表
      await this.db.query(`DROP TABLE IF EXISTS ${TABLE_NAME} CASCADE`);

      // 创建表
      await this.db.query(`
        CREATE TABLE ${TABLE_NAME} (
          id SERIAL PRIMARY KEY,
          user_id BIGINT NOT NULL,
          email VARCHAR(255) NOT NULL,
          username VARCHAR(100) NOT NULL,
          first_name VARCHAR(50),
          last_name VARCHAR(50),
          birth_year INTEGER,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW(),
          status VARCHAR(20) DEFAULT 'active',
          -- 额外字段用于创建更多索引
          field_01 VARCHAR(100),
          field_02 VARCHAR(100),
          field_03 VARCHAR(100),
          field_04 VARCHAR(100),
          field_05 VARCHAR(100),
          field_06 INTEGER,
          field_07 INTEGER,
          field_08 INTEGER,
          field_09 INTEGER,
          field_10 INTEGER,
          field_11 TIMESTAMP,
          field_12 TIMESTAMP,
          field_13 BOOLEAN DEFAULT true,
          field_14 BOOLEAN DEFAULT false,
          field_15 TEXT
        )
      `);

      // 创建大量二级索引
      const indexPromises: Promise<any>[] = [];

      // 单列索引
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_user_id ON ${TABLE_NAME}(user_id)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_email ON ${TABLE_NAME}(email)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_username ON ${TABLE_NAME}(username)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_birth_year ON ${TABLE_NAME}(birth_year)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_created_at ON ${TABLE_NAME}(created_at)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_status ON ${TABLE_NAME}(status)`),
      );

      // 复合索引
      indexPromises.push(
        this.db.query(
          `CREATE INDEX idx_${TABLE_NAME}_name ON ${TABLE_NAME}(first_name, last_name)`,
        ),
      );
      indexPromises.push(
        this.db.query(
          `CREATE INDEX idx_${TABLE_NAME}_user_created ON ${TABLE_NAME}(user_id, created_at)`,
        ),
      );

      // field 字段索引
      for (let i = 1; i <= 15; i++) {
        const fieldNum = i.toString().padStart(2, '0');
        indexPromises.push(
          this.db.query(`CREATE INDEX idx_${TABLE_NAME}_field_${fieldNum} ON ${TABLE_NAME}(field_${fieldNum})`),
        );
      }

      // 额外的复合索引
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_f06_f07 ON ${TABLE_NAME}(field_06, field_07)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_f08_f09_f10 ON ${TABLE_NAME}(field_08, field_09, field_10)`),
      );
      indexPromises.push(
        this.db.query(`CREATE INDEX idx_${TABLE_NAME}_status_created ON ${TABLE_NAME}(status, created_at, user_id)`),
      );

      await Promise.all(indexPromises);

      const indexCount = (
        await this.db.query(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename = $1`,
          [TABLE_NAME],
        )
      ).rows[0].count;

      return indexCount;
    });

    this.results.push({
      testName: '创建表和索引',
      duration,
      details: { indexCount: testConfig.indexCount },
    });
  }

  // 2. 批量插入数据
  async insertTestData(): Promise<void> {
    const { totalRows, batchSize } = testConfig;
    const batches = Math.ceil(totalRows / batchSize);

    this.log('\n批量插入数据（并发执行）...', 'blue');

    // PostgreSQL 参数限制约 65535，每行20个字段，所以每批最多 3000 行
    const PARAMS_PER_ROW = 20;
    const MAX_ROWS_PER_QUERY = Math.floor(65000 / PARAMS_PER_ROW);

    const { duration } = await this.time('批量插入数据', async () => {
      // 生成所有插入任务
      const insertTasks: (() => Promise<void>)[] = [];
      let totalInserted = 0;

      for (let batch = 0; batch < batches; batch++) {
        let batchRowsInserted = 0;
        
        while (batchRowsInserted < batchSize) {
          const rowsThisQuery = Math.min(
            MAX_ROWS_PER_QUERY,
            batchSize - batchRowsInserted,
            totalRows - (batch * batchSize + batchRowsInserted)
          );

          const startRow = batch * batchSize + batchRowsInserted;
          
          // 创建插入任务（闭包保存当前状态）
          insertTasks.push(async () => {
            const values: string[] = [];
            const params: any[] = [];
            let paramCount = 1;

            for (let i = 0; i < rowsThisQuery; i++) {
              const rowNum = startRow + i;

              values.push(`(
                $${paramCount++}, $${paramCount++}, $${paramCount++}, 
                $${paramCount++}, $${paramCount++}, $${paramCount++},
                $${paramCount++}, $${paramCount++}, $${paramCount++},
                $${paramCount++}, $${paramCount++}, $${paramCount++}, $${paramCount++},
                $${paramCount++}, $${paramCount++}, $${paramCount++}, $${paramCount++},
                $${paramCount++}, $${paramCount++}, $${paramCount++}
              )`);

              params.push(
                rowNum + 1,
                `user${rowNum}@example.com`,
                `user${rowNum}`,
                `First${rowNum % 1000}`,
                `Last${rowNum % 1000}`,
                1950 + (rowNum % 70),
                rowNum % 2 === 0 ? 'active' : 'inactive',
                `field01_${rowNum % 100}`,
                `field02_${rowNum % 100}`,
                `field03_${rowNum % 100}`,
                `field04_${rowNum % 100}`,
                `field05_${rowNum % 100}`,
                rowNum % 10000,
                rowNum % 10000,
                rowNum % 10000,
                rowNum % 10000,
                rowNum % 10000,
                rowNum % 2 === 0,
                rowNum % 3 === 0,
                `text_data_${rowNum}`
              );
            }

            const insertQuery = `
              INSERT INTO ${TABLE_NAME} (
                user_id, email, username, first_name, last_name, birth_year, status,
                field_01, field_02, field_03, field_04, field_05,
                field_06, field_07, field_08, field_09, field_10,
                field_13, field_14, field_15
              ) VALUES ${values.join(', ')}
            `;

            try {
              await this.db.query(insertQuery, params);
              totalInserted += rowsThisQuery;

              // 每完成一定数量就输出进度
              if (totalInserted % 100000 < rowsThisQuery) {
                this.log(`已插入 ${Statistics.formatNumber(totalInserted)} 行...`, 'blue');
              }
            } catch (error: any) {
              console.error(`插入失败 (行 ${startRow}-${startRow + rowsThisQuery}):`, error.message);
              throw error;
            }
          });

          batchRowsInserted += rowsThisQuery;
        }
      }

      // 并发执行所有插入任务
      await this.runConcurrent(insertTasks, this.CONCURRENT_LIMIT);
    });

    this.results.push({
      testName: '批量插入数据',
      duration,
      rowsAffected: totalRows,
      throughput: Statistics.calculateThroughput(totalRows, duration),
    });

    // ANALYZE 表以更新统计信息
    await this.db.analyze(TABLE_NAME);
  }

  // 3. 测试更新前的查询性能
  async testQueryPerformanceBeforeUpdate(): Promise<void> {
    const { querySampleSize } = testConfig;
    this.log('\n测试更新前查询性能...', 'blue');

    await this.db.clearCache();
    const queryTimes: number[] = [];

    for (let i = 0; i < querySampleSize; i++) {
      const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
      const start = Date.now();
      await this.db.query(`SELECT * FROM ${TABLE_NAME} WHERE user_id = $1`, [userId]);
      queryTimes.push(Date.now() - start);
    }

    const cacheHitRatio = await this.db.getCacheHitRatio();
    const metrics = Statistics.calculateMetrics(queryTimes, cacheHitRatio);

    this.results.push({
      testName: '更新前查询性能',
      duration: queryTimes.reduce((a, b) => a + b, 0),
      details: metrics,
    });

    this.log(`平均查询时间: ${metrics.avgQueryTime.toFixed(2)}ms`, 'green');
  }

  // 4. 记录更新前的统计信息
  async recordStatsBeforeUpdate(): Promise<void> {
    this.log('\n记录更新前表统计...', 'blue');
    this.statsBeforeUpdate = await this.db.getTableStats(TABLE_NAME);
  }

  // 5. 执行大量更新操作（独立事务模式 + 并发控制）
  async performMassiveUpdates(): Promise<void> {
    const { updateCount, updateBatchGroupSize = 1 } = testConfig;
    this.log('\n执行大量更新操作（独立事务模式）...', 'blue');

    const { duration } = await this.time('大量更新操作（独立事务）', async () => {
      // 将更新分组，每组包含 updateBatchGroupSize 个更新
      const groupCount = Math.ceil(updateCount / updateBatchGroupSize);
      const updateTasks: (() => Promise<void>)[] = [];
      let completed = 0;

      for (let groupIdx = 0; groupIdx < groupCount; groupIdx++) {
        const startIdx = groupIdx * updateBatchGroupSize;
        const endIdx = Math.min(startIdx + updateBatchGroupSize, updateCount);
        const batchSize = endIdx - startIdx;

        updateTasks.push(async () => {
          // 每个任务批量执行多个UPDATE（在同一个连接上）
          const client = await this.db.getClient();
          try {
            for (let i = 0; i < batchSize; i++) {
              const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
              const newBirthYear = 1950 + Math.floor(Math.random() * 70);
              
              await client.query(
                `UPDATE ${TABLE_NAME} SET birth_year = $1 WHERE user_id = $2`,
                [newBirthYear, userId]
              );
            }
          } finally {
            client.release();
          }

          completed += batchSize;
          if (completed % 100000 < batchSize) {
            this.log(`已完成 ${Statistics.formatNumber(completed)} 次更新...`, 'blue');
          }
        });
      }

      // 使用并发控制执行所有更新组
      await this.runConcurrent(updateTasks, this.CONCURRENT_LIMIT);
    });

    this.results.push({
      testName: '大量更新操作（独立事务）',
      duration,
      rowsAffected: updateCount,
      throughput: Statistics.calculateThroughput(updateCount, duration),
      details: {
        mode: `每${updateBatchGroupSize}个UPDATE复用一个连接（减少网络开销）`,
        transactionCount: updateCount,
        avgTimePerUpdate: duration / updateCount,
      },
    });
  }

  // 5b. 对比测试：批量事务模式
  async performBatchTransactionUpdates(): Promise<void> {
    const testUpdateCount = 10000; // 用较小的数量对比
    const transactionBatchSize = 1000; // 每个事务包含1000个UPDATE
    
    this.log('\n执行批量事务更新...', 'blue');

    const { duration } = await this.time('批量事务更新', async () => {
      for (let i = 0; i < testUpdateCount; i += transactionBatchSize) {
        await this.db.transaction(async (client) => {
          for (let j = 0; j < transactionBatchSize && i + j < testUpdateCount; j++) {
            const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
            const newBirthYear = 1950 + Math.floor(Math.random() * 70);

            await client.query(
              `UPDATE ${TABLE_NAME} SET birth_year = $1 WHERE user_id = $2`,
              [newBirthYear, userId]
            );
          }
        });
      }
    });

    const transactionCount = Math.ceil(testUpdateCount / transactionBatchSize);

    this.results.push({
      testName: '批量事务更新',
      duration,
      rowsAffected: testUpdateCount,
      throughput: Statistics.calculateThroughput(testUpdateCount, duration),
      details: {
        mode: `每个事务包含${transactionBatchSize}个UPDATE`,
        transactionCount,
        updatesPerTransaction: transactionBatchSize,
        avgTimePerUpdate: duration / testUpdateCount,
        avgTimePerTransaction: duration / transactionCount,
      },
    });
  }

  // 6. 记录更新后的统计信息
  async recordStatsAfterUpdate(): Promise<void> {
    this.log('\n记录更新后表统计...', 'blue');
    this.statsAfterUpdate = await this.db.getTableStats(TABLE_NAME);
  }

  // 7. 测试更新后的查询性能
  async testQueryPerformanceAfterUpdate(): Promise<void> {
    const { querySampleSize } = testConfig;
    this.log('\n测试更新后查询性能...', 'blue');

    await this.db.clearCache();
    const queryTimes: number[] = [];

    for (let i = 0; i < querySampleSize; i++) {
      const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
      const start = Date.now();
      await this.db.query(`SELECT * FROM ${TABLE_NAME} WHERE user_id = $1`, [userId]);
      queryTimes.push(Date.now() - start);
    }

    const cacheHitRatio = await this.db.getCacheHitRatio();
    const metrics = Statistics.calculateMetrics(queryTimes, cacheHitRatio);

    this.results.push({
      testName: '更新后查询性能（有膨胀）',
      duration: queryTimes.reduce((a, b) => a + b, 0),
      details: metrics,
    });

    this.log(`平均查询时间: ${metrics.avgQueryTime.toFixed(2)}ms`, 'green');
  }

  // 8. 测试 VACUUM 效果
  async testVacuumEffect(): Promise<void> {
    this.log('\n测试 VACUUM 效果...', 'blue');

    // 执行 VACUUM
    const vacuumDuration = await this.time('VACUUM 操作', async () => {
      return await this.db.vacuum(TABLE_NAME, false);
    });

    this.results.push({
      testName: 'VACUUM 操作',
      duration: vacuumDuration.result,
    });

    // 测试 VACUUM 后的查询性能
    const { querySampleSize } = testConfig;
    const queryTimes: number[] = [];

    for (let i = 0; i < querySampleSize; i++) {
      const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
      const start = Date.now();
      await this.db.query(`SELECT * FROM ${TABLE_NAME} WHERE user_id = $1`, [userId]);
      queryTimes.push(Date.now() - start);
    }

    const cacheHitRatio = await this.db.getCacheHitRatio();
    const metrics = Statistics.calculateMetrics(queryTimes, cacheHitRatio);

    this.results.push({
      testName: 'VACUUM后查询性能',
      duration: queryTimes.reduce((a, b) => a + b, 0),
      details: metrics,
    });

    // VACUUM FULL 测试
    const vacuumFullDuration = await this.time('VACUUM FULL 操作', async () => {
      return await this.db.vacuum(TABLE_NAME, true);
    });

    this.results.push({
      testName: 'VACUUM FULL 操作',
      duration: vacuumFullDuration.result,
    });
  }

  // 9. 测试索引扫描性能
  async testIndexScanPerformance(): Promise<void> {
    this.log('\n测试多种索引扫描性能...', 'blue');

    // 测试1: 单列索引查询
    const singleIndexTimes: number[] = [];
    for (let i = 0; i < 100; i++) {
      const birthYear = 1950 + Math.floor(Math.random() * 70);
      const start = Date.now();
      await this.db.query(`SELECT * FROM ${TABLE_NAME} WHERE birth_year = $1 LIMIT 10`, [
        birthYear,
      ]);
      singleIndexTimes.push(Date.now() - start);
    }

    // 测试2: 复合索引查询
    const compoundIndexTimes: number[] = [];
    for (let i = 0; i < 100; i++) {
      const firstName = `First${Math.floor(Math.random() * 1000)}`;
      const lastName = `Last${Math.floor(Math.random() * 1000)}`;
      const start = Date.now();
      await this.db.query(
        `SELECT * FROM ${TABLE_NAME} WHERE first_name = $1 AND last_name = $2 LIMIT 10`,
        [firstName, lastName],
      );
      compoundIndexTimes.push(Date.now() - start);
    }

    // 测试3: 范围查询
    const rangeScanTimes: number[] = [];
    for (let i = 0; i < 100; i++) {
      const startYear = 1950 + Math.floor(Math.random() * 50);
      const start = Date.now();
      await this.db.query(
        `SELECT * FROM ${TABLE_NAME} WHERE birth_year BETWEEN $1 AND $2 LIMIT 100`,
        [startYear, startYear + 10],
      );
      rangeScanTimes.push(Date.now() - start);
    }

    // 测试4: 多索引 OR 查询
    const multiIndexTimes: number[] = [];
    for (let i = 0; i < 100; i++) {
      const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
      const birthYear = 1950 + Math.floor(Math.random() * 70);
      const start = Date.now();
      await this.db.query(
        `SELECT * FROM ${TABLE_NAME} WHERE user_id = $1 OR birth_year = $2 LIMIT 10`,
        [userId, birthYear],
      );
      multiIndexTimes.push(Date.now() - start);
    }

    const cacheHitRatio = await this.db.getCacheHitRatio();

    this.results.push({
      testName: '索引扫描性能测试',
      duration: 0,
      details: {
        singleIndex: Statistics.calculateMetrics(singleIndexTimes, cacheHitRatio),
        compoundIndex: Statistics.calculateMetrics(compoundIndexTimes, cacheHitRatio),
        rangeScan: Statistics.calculateMetrics(rangeScanTimes, cacheHitRatio),
        multiIndex: Statistics.calculateMetrics(multiIndexTimes, cacheHitRatio),
      },
    });
  }

  // 10. 测试写放大效应
  async testWriteAmplification(): Promise<void> {
    this.log('\n测试写放大效应...', 'blue');

    // 重置统计
    await this.db.resetStats();

    // 执行1000次单字段更新
    const updateCount = 1000;
    const { duration } = await this.time('执行单字段更新', async () => {
      for (let i = 0; i < updateCount; i++) {
        const userId = Math.floor(Math.random() * testConfig.totalRows) + 1;
        const newBirthYear = 1950 + Math.floor(Math.random() * 70);
        await this.db.query(
          `UPDATE ${TABLE_NAME} SET birth_year = $1 WHERE user_id = $2`,
          [newBirthYear, userId],
        );
      }
    });

    // 获取WAL统计
    const walStatsResult = await this.db.query(`
      SELECT 
        pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0') as wal_bytes,
        pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')) as wal_size
    `);

    const indexCountResult = await this.db.query(
      `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename = $1`,
      [TABLE_NAME]
    );
    const indexCount = parseInt(indexCountResult.rows[0].count);

    const walSize = walStatsResult.rows[0]?.wal_size || 'N/A';

    this.results.push({
      testName: '写放大测试',
      duration,
      rowsAffected: updateCount,
      details: {
        updatesPerSecond: Statistics.calculateThroughput(updateCount, duration),
        indexCount,
        estimatedPhysicalWrites: updateCount * (1 + indexCount), // 1个表写入 + N个索引写入
        walSize,
        note: '每次UPDATE需要写入新tuple + 更新所有索引',
      },
    });
  }

  // 辅助函数：打印表统计
  private printTableStats(stats: TableStats, indexes: any[]): void {
    console.log(`\n━━━ 表统计信息 ━━━`);
    console.log(`表名: ${stats.tableName}`);
    console.log(`表大小: ${stats.tableSize} (${Statistics.formatNumber(stats.tableSizeBytes)} bytes)`);
    console.log(`索引大小: ${stats.indexesSize} (${Statistics.formatNumber(stats.indexesSizeBytes)} bytes)`);
    console.log(`总大小: ${stats.totalSize} (${Statistics.formatNumber(stats.totalSizeBytes)} bytes)`);
    console.log(`活元组: ${Statistics.formatNumber(stats.liveTuples)}`);
    console.log(`死元组: ${Statistics.formatNumber(stats.deadTuples)}`);
    console.log(`膨胀比率: ${(stats.bloatRatio * 100).toFixed(2)}%`);
    console.log(`\n索引详情 (前10个):`);
    indexes.slice(0, 10).forEach((idx) => {
      console.log(`  - ${idx.indexName}: ${idx.indexSize}`);
    });
    console.log(`总索引数: ${indexes.length}`);
  }

  // 打印最终报告
  async printFinalReport(): Promise<void> {
    console.log('\n');
    console.log('═'.repeat(100));
    console.log(' '.repeat(30) + 'PostgreSQL 性能测试报告');
    console.log('═'.repeat(100));

    // 1. 测试配置
    console.log('\n【测试配置】');
    console.log(`  数据量: ${Statistics.formatNumber(testConfig.totalRows)} 行 | 索引: ${testConfig.indexCount} 个 | 更新: ${Statistics.formatNumber(testConfig.updateCount)} 次`);

    // 2. 查询性能对比表格
    const queryBefore = this.results.find((r) => r.testName === '更新前查询性能')?.details as PerformanceMetrics;
    const queryAfter = this.results.find((r) => r.testName === '更新后查询性能（有膨胀）')?.details as PerformanceMetrics;
    const queryVacuum = this.results.find((r) => r.testName === 'VACUUM后查询性能')?.details as PerformanceMetrics;

    if (queryBefore && queryAfter && queryVacuum) {
      console.log('\n【查询性能对比】');
      console.log('┌─────────────┬───────────┬─────────┬─────────┬──────────┬────────┐');
      console.log('│   阶段      │  平均耗时 │   P50   │   P95   │   P99    │ 缓存%  │');
      console.log('├─────────────┼───────────┼─────────┼─────────┼──────────┼────────┤');
      console.log(`│ 更新前      │  ${queryBefore.avgQueryTime.toFixed(2).padStart(6)}ms │ ${queryBefore.p50.toFixed(0).padStart(5)}ms │ ${queryBefore.p95.toFixed(0).padStart(5)}ms │ ${queryBefore.p99.toFixed(0).padStart(6)}ms │ ${queryBefore.cacheHitRatio.toFixed(1).padStart(5)}% │`);
      console.log(`│ 更新后      │  ${queryAfter.avgQueryTime.toFixed(2).padStart(6)}ms │ ${queryAfter.p50.toFixed(0).padStart(5)}ms │ ${queryAfter.p95.toFixed(0).padStart(5)}ms │ ${queryAfter.p99.toFixed(0).padStart(6)}ms │ ${queryAfter.cacheHitRatio.toFixed(1).padStart(5)}% │`);
      console.log(`│ VACUUM后    │  ${queryVacuum.avgQueryTime.toFixed(2).padStart(6)}ms │ ${queryVacuum.p50.toFixed(0).padStart(5)}ms │ ${queryVacuum.p95.toFixed(0).padStart(5)}ms │ ${queryVacuum.p99.toFixed(0).padStart(6)}ms │ ${queryVacuum.cacheHitRatio.toFixed(1).padStart(5)}% │`);
      console.log('└─────────────┴───────────┴─────────┴─────────┴──────────┴────────┘');
      
      const degradation = ((queryAfter.avgQueryTime / queryBefore.avgQueryTime - 1) * 100).toFixed(1);
      console.log(`  性能变化: 更新后 ${degradation}% | VACUUM恢复效果: ${((queryVacuum.avgQueryTime / queryBefore.avgQueryTime - 1) * 100).toFixed(1)}%`);
    }

    // 3. 表膨胀对比
    if (this.statsBeforeUpdate && this.statsAfterUpdate) {
      const tableIncrease = ((this.statsAfterUpdate.tableSizeBytes / this.statsBeforeUpdate.tableSizeBytes - 1) * 100).toFixed(1);
      const indexIncrease = ((this.statsAfterUpdate.indexesSizeBytes / this.statsBeforeUpdate.indexesSizeBytes - 1) * 100).toFixed(1);
      
      console.log('\n【表膨胀统计】');
      console.log('┌──────────────┬─────────────┬─────────────┬─────────────┬────────────┐');
      console.log('│   指标       │   更新前    │   更新后    │    增量     │   膨胀率   │');
      console.log('├──────────────┼─────────────┼─────────────┼─────────────┼────────────┤');
      console.log(`│ 表大小       │ ${this.statsBeforeUpdate.tableSize.padStart(11)} │ ${this.statsAfterUpdate.tableSize.padStart(11)} │ ${Statistics.formatBytes(this.statsAfterUpdate.tableSizeBytes - this.statsBeforeUpdate.tableSizeBytes).padStart(11)} │ ${('+' + tableIncrease + '%').padStart(10)} │`);
      console.log(`│ 索引大小     │ ${this.statsBeforeUpdate.indexesSize.padStart(11)} │ ${this.statsAfterUpdate.indexesSize.padStart(11)} │ ${Statistics.formatBytes(this.statsAfterUpdate.indexesSizeBytes - this.statsBeforeUpdate.indexesSizeBytes).padStart(11)} │ ${('+' + indexIncrease + '%').padStart(10)} │`);
      console.log(`│ 总大小       │ ${this.statsBeforeUpdate.totalSize.padStart(11)} │ ${this.statsAfterUpdate.totalSize.padStart(11)} │ ${Statistics.formatBytes(this.statsAfterUpdate.totalSizeBytes - this.statsBeforeUpdate.totalSizeBytes).padStart(11)} │ ${('+' + ((this.statsAfterUpdate.totalSizeBytes / this.statsBeforeUpdate.totalSizeBytes - 1) * 100).toFixed(1) + '%').padStart(10)} │`);
      console.log('└──────────────┴─────────────┴─────────────┴─────────────┴────────────┘');
      console.log(`  死元组: ${Statistics.formatNumber(this.statsAfterUpdate.deadTuples)} (${(this.statsAfterUpdate.bloatRatio * 100).toFixed(1)}%)`);
    }

    // 4. 事务性能对比
    const independentTxn = this.results.find((r) => r.testName === '大量更新操作（独立事务）');
    const batchTxn = this.results.find((r) => r.testName === '批量事务更新');

    if (independentTxn && batchTxn) {
      const speedup = (batchTxn.throughput! / independentTxn.throughput!).toFixed(2);
      console.log('\n【事务性能对比】');
      console.log('┌──────────────────┬────────────┬─────────────┬───────────┐');
      console.log('│   模式           │  吞吐量    │  单次耗时   │  事务数   │');
      console.log('├──────────────────┼────────────┼─────────────┼───────────┤');
      console.log(`│ 独立事务(auto)   │ ${Statistics.formatNumber(independentTxn.throughput!).padStart(7)} /s │ ${independentTxn.details?.avgTimePerUpdate.toFixed(3).padStart(9)}ms │ ${Statistics.formatNumber(independentTxn.details?.transactionCount).padStart(9)} │`);
      console.log(`│ 批量事务(1000条) │ ${Statistics.formatNumber(batchTxn.throughput!).padStart(7)} /s │ ${batchTxn.details?.avgTimePerUpdate.toFixed(3).padStart(9)}ms │ ${Statistics.formatNumber(batchTxn.details?.transactionCount).padStart(9)} │`);
      console.log('└──────────────────┴────────────┴─────────────┴───────────┘');
      console.log(`  性能提升: ${speedup}x (批量事务减少fsync开销)`);
    }

    // 5. 写放大分析
    const writeAmp = this.results.find((r) => r.testName === '写放大测试');
    if (writeAmp && this.statsBeforeUpdate) {
      const indexCount = writeAmp.details?.indexCount || 27;
      const amplification = (1 + indexCount).toFixed(0);
      console.log('\n【写放大效应】');
      console.log(`  索引数量: ${indexCount} | 写放大系数: ${amplification}x`);
      console.log(`  逻辑更新: ${Statistics.formatNumber(testConfig.updateCount)} 次 → 物理写入: ~${Statistics.formatNumber(testConfig.updateCount * (1 + indexCount))} 次`);
    }

    // 6. VACUUM 效果
    const vacuumResult = this.results.find((r) => r.testName === 'VACUUM 操作');
    const vacuumFullResult = this.results.find((r) => r.testName === 'VACUUM FULL 操作');
    
    if (vacuumResult && vacuumFullResult) {
      console.log('\n【VACUUM 操作】');
      console.log(`  VACUUM:      ${Statistics.formatDuration(vacuumResult.duration).padStart(8)} | VACUUM FULL: ${Statistics.formatDuration(vacuumFullResult.duration).padStart(8)} (${(vacuumFullResult.duration / vacuumResult.duration).toFixed(1)}x)`);
    }

    // 7. 吞吐量统计
    const insertResult = this.results.find((r) => r.testName === '批量插入数据');
    if (insertResult) {
      console.log('\n【吞吐量统计】');
      console.log(`  批量插入: ${Statistics.formatNumber(insertResult.throughput!)} ops/s (${Statistics.formatDuration(insertResult.duration)})`);
      if (independentTxn) {
        console.log(`  独立更新: ${Statistics.formatNumber(independentTxn.throughput!)} ops/s (${Statistics.formatDuration(independentTxn.duration)})`);
      }
      if (batchTxn) {
        console.log(`  批量更新: ${Statistics.formatNumber(batchTxn.throughput!)} ops/s (${Statistics.formatDuration(batchTxn.duration)})`);
      }
    }

    console.log('\n' + '═'.repeat(100));
    console.log('测试完成 | ' + new Date().toLocaleString('zh-CN'));
    console.log('═'.repeat(100) + '\n');
  }

  private printDetails(obj: any, indent: number = 0): void {
    const prefix = ' '.repeat(indent);
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        console.log(`${prefix}${key}:`);
        this.printDetails(value, indent + 2);
      } else {
        console.log(`${prefix}${key}: ${value}`);
      }
    }
  }

  // 主测试流程
  async run(): Promise<void> {
    try {
      console.log('\n');
      console.log('═'.repeat(80));
      console.log('         PostgreSQL 性能测试 - Uber 案例复现');
      console.log('═'.repeat(80));
      console.log('\n测试将验证以下问题:');
      console.log('  1. 写放大 (Write Amplification)');
      console.log('  2. 表膨胀 (Table Bloat)');
      console.log('  3. 查询性能劣化');
      console.log('  4. 索引维护成本');
      console.log('  5. VACUUM 效果');
      console.log('  6. 事务提交开销对比');
      console.log('\n');

      // 执行测试步骤
      await this.createTableWithIndexes();
      await this.insertTestData();
      await this.testQueryPerformanceBeforeUpdate();
      await this.recordStatsBeforeUpdate();
      await this.performMassiveUpdates();
      await this.performBatchTransactionUpdates(); // 对比批量事务性能
      await this.recordStatsAfterUpdate();
      await this.testQueryPerformanceAfterUpdate();
      await this.testVacuumEffect();
      await this.testIndexScanPerformance();
      await this.testWriteAmplification();

      // 打印最终报告
      await this.printFinalReport();
    } catch (error) {
      console.error('测试过程中出错:', error);
      throw error;
    } finally {
      await this.db.close();
    }
  }
}

// 执行测试
const test = new PostgreSQLPerformanceTest();
test.run().catch(console.error);