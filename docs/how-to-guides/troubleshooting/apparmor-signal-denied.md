# 容器内信号被 AppArmor 拒绝（gosu 自旋、数据库起不来）

> **状态（2026-12-18）**：已由 upstream 修复并落地。containerd v2.3.8 / v2.4.3
> 在 CRI AppArmor profile 里加入了 stack 标签的 `signal`/`ptrace` 规则
> （containerd PR [#14487](https://github.com/containerd/containerd/pull/14487)），
> k3s v1.37.4 起内置 containerd v2.3.8-k3s1。本集群已升级、重载 profile，
> 并把 `kernel.apparmor_restrict_unprivileged_unconfined` 恢复为默认 `1`；
> `metal` 层的 `=0` workaround 已删除。下文保留作排障参考。

## 症状

- 数据库容器（官方 `postgres`/`mysql`，或任何 entrypoint 走 `gosu` 的镜像）一直
  `CrashLoopBackOff` 或「Running 但端口没监听」，**日志几乎为空**。
- 依赖它的应用报连不上库，例如：
  - `casdoor`: `panic: dial tcp 10.43.36.163:5432: connect: no route to host`
    （该应用属已下线的 `lobe-chat`，见 v2026.11.20；同样的报错会出在任何依赖 `postgres`/`mysql` 的应用上）
  - `semaphore`: `Pinging database on semaphore-mysql port 3306...` 一直重试
- 宿主机上能看到 `gosu mysql ...` / `gosu postgres ...` 进程**占满一个 CPU 核**，
  但没有真正的 `mysqld` / `postgres` 进程。
- Pod 状态具有迷惑性：没有 readiness probe 的库会一直显示 `Running 1/1`。

## 快速判定

```sh
# 1) 是否有 gosu 在自旋（%CPU 接近 100，且没有真实服务进程）
ssh <node> 'ps -eo pid,stat,pcpu,etime,cmd | grep -E "gosu|mysqld|postgres" | grep -v grep'

# 2) 容器内信号是否被拒绝（决定性判据）
kubectl -n <ns> run sigtest --image=mysql:8 --restart=Never --command -- \
  /bin/sh -c 'sleep 60 & p=$!; sleep 1; kill -TERM $p; echo kill_rc=$?'
kubectl -n <ns> logs sigtest
#   正常: kill_rc=0
#   故障: kill: (N) - Permission denied   → 命中本问题
```

再看调用栈与内核判定（可选，但能一次定死）：

```sh
# Go 的全线程 setuid 广播卡在自旋
sudo perf record -g -p <gosu-pid> -- sleep 3 && sudo perf report -i perf.data --stdio | head -20
#   runtime.osyield → syscall.AllThreadsSyscall → syscall.Setgid → main.SetupUser

# AppArmor 把信号吃掉（-13 即 EPERM，且没有 signal_generate 事件）
sudo bpftrace -e '
  kretprobe:apparmor_task_kill /comm == "gosu"/ { printf("ret=%d\n", retval); }
  tracepoint:signal:signal_generate /comm == "gosu"/ { printf("sig=%d\n", args->sig); }'

# 任务标签是 stacking 形态
sudo cat /proc/<pid>/attr/current
#   cri-containerd.apparmor.d//&unconfined (enforce)
```

## 根因

内核 `7.0.0-42`（Ubuntu 26.04，2026-10-29 由 `7.0.0-38` 升级）配合
`kernel.apparmor_restrict_unprivileged_unconfined=1` 时，容器的 profile 转换会被
改成 **stacking**，任务标签变成 `cri-containerd.apparmor.d//&unconfined`。

该标签不匹配旧版 containerd CRI profile 里的
`signal ... peer=cri-containerd.apparmor.d` 规则，于是**容器内任意信号投递都返回
EPERM**。后果：

- `gosu` 用 `syscall.AllThreadsSyscall` 给每个线程发 `SIGSETXID` 来广播
  `setgid/setuid`；信号被丢弃 → 等待循环永不结束 → 100% CPU 自旋，永远不会 exec
  出真正的 entrypoint。
- 同样地，glibc 多线程程序的 setuid 广播、postgres 给自身 backend 发信号都会失败。

上游结论：这不是内核 bug，内核的强制 stack 是
[CVE-2026-90231](https://ubuntu.com/security/CVE-2026-90231) 的修复；修在 AppArmor
profile 侧。见 Ubuntu bug [#2172422](https://bugs.launchpad.net/ubuntu/+source/linux/+bug/2172422)。

与存储、CNI 无关：Ceph 全程 `HEALTH_OK`，Service EndpointSlice 正常，
修复后 ClusterIP 与 PodIP 都连通。应用报的 `no route to host` 只是「库没 Ready、
Service 无 endpoint」的下游症状。

## 修复（当前正式方案）

升级到包含修复的版本：**containerd ≥ v2.3.8 / v2.4.3**（k3s **v1.37.4** 起内置
containerd v2.3.8-k3s1）。profile 增加了
`signal (send,receive) peer={{.Name}}//&unconfined` 与对应的 `ptrace` 规则。

**升级后必须重载旧 profile**：containerd 的 `LoadDefaultProfile()` 在 profile
已加载时会直接跳过，而旧 profile 还留在内核里。要么重启节点（kured 的内核升级
重启即可），要么手动卸载后让 containerd 用新模板重新生成：

```sh
# 卸载旧 profile（运行中的容器保留旧标签直到重建；新容器会触发重载）
echo -n cri-containerd.apparmor.d | sudo tee /sys/kernel/security/apparmor/.remove >/dev/null
# 新建任意一个容器后确认 profile 已加载回来
sudo grep cri-containerd /sys/kernel/security/apparmor/profiles
```

同时删除 `metal/roles/prerequisites` 与节点上 `/etc/sysctl.d/90-homelab-prerequisites.conf`
里的 `kernel.apparmor_restrict_unprivileged_unconfined = 0`，恢复默认 `1`：

```sh
sudo sysctl -w kernel.apparmor_restrict_unprivileged_unconfined=1
sudo sed -i '/^kernel.apparmor_restrict_unprivileged_unconfined = 0$/d' \
  /etc/sysctl.d/90-homelab-prerequisites.conf
```

然后重建仍带旧标签的工作负载（至少 gosu 类数据库 Pod），确认新标签下正常。

### 历史应急方案（2026-10-29 ~ 12-18，已废弃）

在 containerd 修复发布前，临时关闭该限制并落盘 sysctl.d，再重建 Pod：
`sysctl -w kernel.apparmor_restrict_unprivileged_unconfined=0`。
**不要再用**，它等于回退 CVE-2026-90231 的加固。

## 验证

```sh
# 节点级：应为 1 / 1
for h in n100-cheshi-0 n100-jumper-0 n100-jumper-1 n100-jumper-2; do
  ssh $h 'sysctl -n kernel.apparmor_restrict_unprivileged_unconfined kernel.apparmor_restrict_unprivileged_userns'
done

# 新容器的标签应为 stacking 形态，且容器内信号可用
kubectl -n <ns> exec <pod> -- cat /proc/1/attr/current
#   cri-containerd.apparmor.d//&unconfined (enforce)
kubectl -n <ns> exec <pod> -- sh -c 'sleep 60 & kill -TERM $! ; echo kill_rc=$?'
#   kill_rc=0

# 数据库级
kubectl -n rsshub exec deploy/database-postgres -- pg_isready
kubectl -n semaphore exec deploy/semaphore-mysql -- mysqladmin ping -h 127.0.0.1 -usemaphore -psemaphore

# 应用级
kubectl -n rsshub logs deploy/rsshub --tail=5       # HTTP server 已监听
kubectl -n semaphore logs deploy/semaphore --tail=5 # Server is running
```

## 回退

新 profile 同时允许普通标签与 stacked 标签的 peer，因此在极端情况下仍可临时
`sysctl -w kernel.apparmor_restrict_unprivileged_unconfined=0` 并把该行写回
sysctl.d（恢复旧行为）；但这是安全降级，只应作为短期手段。

## 风险与遗留

- 已恢复 `apparmor_restrict_unprivileged_unconfined=1` 默认加固；长期不要用
  `=0` 的应急方案。
- 升级前已运行的容器带着旧标签，重建后才按 stacking 策略生效；按需滚动重建即可。
- 同一批节点的另一个独立问题：`node-ip` 中的 IPv6 前缀随 ISP 前缀轮换而过期
  （`240e:3a3:20ba:ae43::/64` → `240e:3a3:2002:6440::/64`），kubelet 每 10s 报
  `failed to validate secondaryNodeIP`，hostNetwork Pod 的 IPv6 endpoint 指向不存在的
  地址。**已于 2026-10-30 修复**：节点 IPv6 改用固定站点 ULA，见
  [节点 IPv6 前缀漂移](node-ipv6-drift.md) 与
  [specs/012](https://github.com/east4ming/homelab2/blob/master/specs/012-stable-node-ula-ipv6/plan.md)。
