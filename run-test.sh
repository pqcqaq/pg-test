#!/bin/bash
echo "========================================"
echo "PostgreSQL 性能测试工具"
echo "========================================"
echo ""
echo "正在运行测试..."
echo ""
node --loader ts-node/esm src/pg-performance-test.ts
