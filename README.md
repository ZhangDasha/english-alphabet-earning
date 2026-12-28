# 英语单词学习 H5

面向 3–6 岁儿童的家长陪伴式英语单词学习 monorepo。安装公开依赖后，自动测试可离线运行，不需要共享数据库或 TTS 密钥。

## 要求

- Node.js 20 或更高版本
- API 使用 PostgreSQL 16 持久化；本地可使用 Docker Compose 或已有本机 PostgreSQL。未提供 `DATABASE_URL`、数据库不可达或未迁移时，API 拒绝启动，不回退到内存。

## 命令

```bash
npm ci                   # 首次准备依赖；后续构建和测试不下载依赖
npm test                 # 离线运行词库、契约、API、H5 测试
npm run build            # 构建词库、API 和 H5 静态资源
```

在终端安全注入本地 `POSTGRES_PASSWORD` 后，使用 Compose 启动数据库：

```bash
docker compose up -d --wait postgres
```

将连接串通过环境变量 `DATABASE_URL` 注入 API 和迁移进程；格式为 `postgresql://learning:<URL 编码后的本地密码>@127.0.0.1:5432/learning`，不要提交实际凭据。若使用自行管理的数据库，则改填对应连接串，并跳过 Compose。

```bash
npm run db:migrate       # 应用尚未执行的 SQL 版本，并载入内置词库；可重复运行
npm run start:api        # 启动 API，默认 http://localhost:3000
```

另开终端运行 `npm run start:web`，在 `http://localhost:4173` 打开 H5。重启服务时保留数据库和 Compose 命名卷。不要使用 `docker compose down -v` 清理有保留需求的数据库。

使用 pnpm 时，先执行 `pnpm install --frozen-lockfile`，再运行相同的脚本。

`GLM_TTS_API_KEY` 只在 API 进程环境变量中配置。没有配置时 TTS 返回 503，学习卡片和答题仍可用。旧版 `DATA_FILE` 不再是运行时数据源，也不会被自动导入或删除；若有需保留的旧文件，请先备份，并在切换前确认单独的数据迁移方案。生产迁移前须备份和演练，不应把本地 Compose 当作生产配置。

目录：

- `apps/web`：移动优先的 H5 学习界面
- `apps/api`：认证、儿童归属、练习幂等、进度和 TTS 代理
- `packages/content`：内置主题和单词卡片
- `packages/contracts`：API 错误码与 DTO 约定
- `db/migrations`：PostgreSQL 版本化 schema
