export const dbConfig = {
  host: '192.168.34.15',
  port: 5432,
  database: 'postgres',
  user: 'postgres',
  password: 'postgres',
  max: 50, // 增加连接池以支持更高并发（远程DB需要更多并发来掩盖网络延迟）
};

export const testConfig = {
  totalRows: 1_000_000, // 总行数
  batchSize: 10_000, // 批量插入大小
  indexCount: 30, // 二级索引数量
  updateCount: 3_000_000, // 更新次数
  updateBatchSize: 1000, // 更新批次大小（已废弃，改用并发控制）
  querySampleSize: 1000, // 查询测试样本数
  concurrentLimit: 20, // 降低并发限制，保持连接稳定（远程DB连接不稳定时需降低并发）
  updateBatchGroupSize: 100, // 每个并发任务批量执行N个UPDATE（减少网络往返）
};

// export const testConfig = {
//   totalRows: 10_000, // 总行数（快速测试：1万行，约 1-2 分钟）
//   batchSize: 5_000, // 批量插入大小
//   indexCount: 30, // 二级索引数量
//   updateCount: 30_000, // 更新次数（快速测试：3万次）
//   updateBatchSize: 1000, // 更新批次大小（已废弃，改用并发控制）
//   querySampleSize: 100, // 查询测试样本数（快速测试：100次）
//   concurrentLimit: 10, // 并发限制（建议 <= 连接池的一半，避免连接池耗尽）
// };