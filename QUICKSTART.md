# 快速开始指南

## 1. 安装依赖

```bash
npm install
```

## 2. 配置数据库

编辑 `src/config.ts`，修改数据库连接信息：

```typescript
export const dbConfig = {
  host: 'localhost',
  port: 5432,
  database: 'postgres',
  user: 'postgres',
  password: '你的密码',  // ← 修改这里
  max: 20,
};
```

## 3. 运行测试

```bash
npm start
```

或者使用 nodemon 自动重载：

```bash
npm run dev
```

## 4. 测试输出

测试会输出以下内容：

- 创建表和索引的耗时
- 批量插入数据的性能
- 更新前后的查询性能对比
- 表膨胀统计
- VACUUM 操作效果
- 写放大系数分析

## 5. 调整测试规模

如需快速测试（约5-10分钟），可修改 `src/config.ts`：   

```typescript
export const testConfig = {
  totalRows: 100_000,        // 10万行（而非100万）
  updateCount: 300_000,      // 30万次更新（而非300万）
  querySampleSize: 100,      // 100次查询（而非1000次）
  // ... 其他保持不变
};
```

## 常见问题

### Q: 测试需要多长时间？

- 默认配置（100万行 + 300万次更新）：30-60分钟
- 快速配置（10万行 + 30万次更新）：5-10分钟

### Q: 需要多少磁盘空间？

- 默认配置：约 10-15GB
- 快速配置：约 1-2GB

### Q: 可以在生产数据库运行吗？

不建议！测试会创建大量数据并执行大量更新操作。

### Q: 测试失败怎么办？

1. 检查数据库连接信息是否正确
2. 确保数据库用户有足够权限（CREATE TABLE, VACUUM 等）
3. 检查磁盘空间是否充足
4. 查看控制台的错误信息

## 测试数据清理

测试完成后，可以手动删除测试表：

```sql
DROP TABLE IF EXISTS perf_test_users CASCADE;
```

或者再次运行测试会自动清理旧表。
