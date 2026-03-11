# PostgreSQL 性能测试工具

[![License](https://img.shields.io/github/license/pqcqaq/pg-test.svg)](/LICENSE)

基于 Uber 官方博客的 PostgreSQL 已知问题分析的性能测试工具。

## 测试内容

本工具复现并测试以下 PostgreSQL 的已知问题：

1. **写放大 (Write Amplification)** - 多索引情况下的更新性能
2. **表膨胀 (Table Bloat)** - 大量更新后的表和索引膨胀
3. **查询性能劣化** - 膨胀对查询性能的影响  
4. **VACUUM 效果** - VACUUM 和 VACUUM FULL 的性能对比
5. **索引扫描性能** - 各种索引查询场景的性能测试

---

## 安装依赖

```bash
npm install
```

## 配置数据库

编辑 `src/config.ts` 文件，配置你的 PostgreSQL 数据库连接信息：

```typescript
export const dbConfig = {
  host: 'localhost',
  port: 5432,
  database: 'postgres',
  user: 'postgres',
  password: 'your_password_here',  // 修改为你的密码
  max: 20,
};

export const testConfig = {
  totalRows: 1_000_000,      // 总行数
  batchSize: 10_000,         // 批量插入大小
  indexCount: 30,            // 二级索引数量
  updateCount: 3_000_000,    // 更新次数
  updateBatchSize: 1000,     // 更新批次大小
  querySampleSize: 1000,     // 查询测试样本数
};
```

---

## 运行测试

### 方式 1：直接运行（推荐）

```bash
npm run dev
```

这会使用 nodemon 监听文件变化并自动重启。

### 方式 2：使用 ts-node

```bash
npx tsx src/pg-performance-test.ts
```

---

## 测试流程

测试将按以下顺序执行：

1. 创建测试表和 30 个二级索引
2. 批量插入 100 万行测试数据
3. 测试更新前的查询性能（基准）
4. 记录更新前的表统计信息
5. 执行 300 万次随机更新操作
6. 记录更新后的表统计信息
7. 测试更新后的查询性能（观察性能劣化）
8. 测试 VACUUM 和 VACUUM FULL 的效果
9. 测试各种索引扫描性能
10. 测试写放大效应

---

## 输出结果

测试完成后会输出详细报告，包括：

### 📊 测试配置
- 总行数、索引数量、更新次数等

### ⏱️ 性能测试结果
- 每个测试步骤的耗时、吞吐量和详细指标

### 📈 关键指标对比
- 查询性能对比（更新前 vs 更新后 vs VACUUM后）
- P95、P99 延迟对比
- 缓存命中率变化

### 💥 表膨胀分析
- 表大小变化和膨胀率
- 索引大小变化和膨胀率
- 死元组数量和占比
- 写放大系数计算

### 🧹 VACUUM 操作分析
- VACUUM vs VACUUM FULL 耗时对比
- 空间回收效果

### ✅ 测试结论
验证的 PostgreSQL 问题和优化建议

---

## 注意事项

1. **数据库权限**：需要有创建表、索引、VACUUM 等权限
2. **测试时间**：完整测试可能需要 30-60 分钟（取决于硬件）
3. **磁盘空间**：确保有足够的磁盘空间（建议 > 10GB）
4. **生产环境**：不要在生产环境运行此测试
5. **缓存清理**：某些缓存清理操作需要 superuser 权限

---

## 调整测试参数

如果需要快速测试，可以在 `src/config.ts` 中调整参数：

```typescript
export const testConfig = {
  totalRows: 100_000,        // 减少到 10 万行
  updateCount: 300_000,      // 减少到 30 万次更新
  querySampleSize: 100,      // 减少查询样本
  // ...其他参数保持不变
};
```

---

## 技术栈

- **TypeScript** - 类型安全的 JavaScript
- **pg** - PostgreSQL 客户端
- **Node.js** - 运行时环境

---

## 项目结构

```
src/
├── config.ts                 # 数据库和测试配置
├── types.ts                  # TypeScript 类型定义
├── pg-performance-test.ts    # 主测试文件
└── utils/
    ├── db.ts                 # 数据库工具类
    ├── statistics.ts         # 统计计算工具
    └── helper.ts             # 辅助函数
```

---

## 参考资料

- [Why Uber Engineering Switched from Postgres to MySQL](https://www.uber.com/en-US/blog/postgres-to-mysql-migration/)
- PostgreSQL 官方文档
- PostgreSQL MVCC 和 VACUUM 机制

---

## License

MIT
