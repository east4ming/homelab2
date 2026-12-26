# Updating documentation (this website)

This project uses the [Diátaxis](https://diataxis.fr) technical documentation framework.
The website is generated using [Material for MkDocs](https://squidfunk.github.io/mkdocs-material) and can be viewed at [homelab2.e-whisper.com](https://homelab2.e-whisper.com).

There are 4 main parts:

- [Getting started (tutorials)](https://diataxis.fr/tutorials): learning-oriented
- [Concepts (explanation)](https://diataxis.fr/explanation): understanding-oriented
- [How-to guides](https://diataxis.fr/how-to-guides): goal-oriented
- [Reference](https://diataxis.fr/reference): information-oriented

## Local development

To edit and view locally, run:

```sh
make docs
```

Then visit [localhost:8000](http://localhost:8000)

## Deployment

文档站部署在 [Cloudflare Pages](https://developers.cloudflare.com/pages/) 上，由 `master` 分支推送触发生产构建，其他分支触发预览构建。Pages 项目设置必须与仓库的 uv 文档工具链一致：

| 设置项 | 值 |
| --- | --- |
| Production branch | `master` |
| Build command | `pip install uv && uv run --frozen --only-group docs mkdocs build --strict` |
| Build output directory | `site` |
| Environment variable | `SKIP_DEPENDENCY_INSTALL=1` |
| Environment variable | `PYTHON_VERSION=3.13` |

`SKIP_DEPENDENCY_INSTALL=1` 用于关闭 Cloudflare Pages 的 Python 自动依赖安装：该机制会检测根目录的 `pyproject.toml` 并执行裸 `pip install .`，而本项目通过 `[tool.uv] package = false` 声明为非打包项目，文档依赖也只放在 `docs` dependency group 中，自动安装因此必然失败。

构建命令只从 `pyproject.toml` + `uv.lock` 安装 `docs` 组，再执行与 `docs/Dockerfile` 相同的 `mkdocs build --strict`，使本地、镜像与 Pages 使用同一份锁定依赖。

To deploy, see this documentation: [MkDocs · Cloudflare Pages docs](https://developers.cloudflare.com/pages/framework-guides/deploy-an-mkdocs-site/#_top).
