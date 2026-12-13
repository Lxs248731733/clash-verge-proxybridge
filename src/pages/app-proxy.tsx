import {
  AddRounded,
  AppsOutlined,
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  DeleteOutlineRounded,
  EditOutlined,
  FolderOpenOutlined,
  LayersOutlined,
  PlayCircleOutlineRounded,
  RefreshRounded,
  SearchRounded,
  StopCircleOutlined,
  TuneRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Switch,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from '@mui/material'
import { open as openFileDialog } from '@tauri-apps/plugin-dialog'
import { nanoid } from 'nanoid'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getProxies } from 'tauri-plugin-mihomo-api'

import { BasePage } from '@/components/base'
import { useVerge } from '@/hooks/use-verge'
import {
  getAppProxyStatus,
  getRunningProcesses,
  saveAppProxyRules,
  setAppProxyEnabled,
  setAppProxyOsd,
  type AppProxyRuleStats,
  type AppProxyStatus,
  type IAppProxyRule,
  type RunningProcessInfo,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import parseTraffic from '@/utils/parse-traffic'

const formatBytes = (bytes?: number) => {
  const [val, unit] = parseTraffic(bytes ?? 0)
  return `${val} ${unit}`
}

const formatSpeed = (bytesPerSec?: number) => {
  const [val, unit] = parseTraffic(bytesPerSec ?? 0)
  return `${val} ${unit}/s`
}

const extractFileName = (filePath: string) => {
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] || filePath
}

const AppProxyPage = () => {
  const theme = useTheme()
  const { verge, mutateVerge } = useVerge()

  const [status, setStatus] = useState<AppProxyStatus | null>(null)
  const [activeProxyName, setActiveProxyName] = useState<string>('127.0.0.1:7897')
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)

  // 运行中的进程弹窗
  const [processDialogOpen, setProcessDialogOpen] = useState(false)
  const [processes, setProcesses] = useState<RunningProcessInfo[]>([])
  const [processLoading, setProcessLoading] = useState(false)
  const [processSearch, setProcessSearch] = useState('')

  // 手动添加 / 编辑规则弹窗
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [formProcessName, setFormProcessName] = useState('')
  const [formExePath, setFormExePath] = useState('')
  const [formAction, setFormAction] = useState<'PROXY' | 'DIRECT' | 'BLOCK'>(
    'PROXY',
  )
  const [formProtocol, setFormProtocol] = useState<'BOTH' | 'TCP' | 'UDP'>(
    'BOTH',
  )
  const [formNote, setFormNote] = useState('')

  // OSD 编辑弹窗
  const [osdDialogOpen, setOsdDialogOpen] = useState(false)

  const rules: IAppProxyRule[] = useMemo(
    () => verge?.app_proxy_rules ?? [],
    [verge?.app_proxy_rules],
  )
  const enabled = Boolean(verge?.enable_app_proxy)
  const globalOsd = Boolean(verge?.app_proxy_global_osd)
  const windowOsd = Boolean(verge?.app_proxy_window_osd)

  useEffect(() => {
    let mounted = true
    void getProxies()
      .then((res) => {
        if (!mounted || !res?.proxies) return
        const entries = Object.values(res.proxies)
        const selector = entries.find(
          (p) => p.type === 'Selector' && typeof p.now === 'string' && p.now,
        )
        const globalNode = res.proxies.GLOBAL
        const name = selector?.now || globalNode?.now
        if (name) {
          setActiveProxyName(name)
        } else if (status?.proxy_port) {
          setActiveProxyName(`127.0.0.1:${status.proxy_port}`)
        }
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [status?.proxy_port])

  const fetchStatus = useCallback(async () => {
    try {
      const res = await getAppProxyStatus()
      setStatus(res)
    } catch (err) {
      console.error('获取应用代理状态失败:', err)
    }
  }, [])

  useEffect(() => {
    void fetchStatus()
    const timer = window.setInterval(() => {
      void fetchStatus()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [fetchStatus])

  const ruleStatsMap = useMemo(() => {
    const map = new Map<string, AppProxyRuleStats>()
    status?.rule_stats?.forEach((item) => {
      map.set(item.rule_id, item)
    })
    return map
  }, [status?.rule_stats])

  const handleToggleMaster = async (checked: boolean) => {
    if (syncing) return
    setSyncing(true)
    try {
      const nextStatus = await setAppProxyEnabled(checked)
      setStatus(nextStatus)
      mutateVerge((prev) =>
        prev ? { ...prev, enable_app_proxy: checked } : prev,
      )
      showNotice.success(checked ? '应用代理已开启' : '应用代理已停止')
    } catch (err) {
      showNotice.error(err)
    } finally {
      setSyncing(false)
    }
  }

  const persistRules = async (nextRules: IAppProxyRule[]) => {
    setSyncing(true)
    try {
      const nextStatus = await saveAppProxyRules(nextRules)
      setStatus(nextStatus)
      mutateVerge((prev) =>
        prev ? { ...prev, app_proxy_rules: nextRules } : prev,
      )
    } catch (err) {
      showNotice.error(err)
    } finally {
      setSyncing(false)
    }
  }

  const handleToggleRule = async (id: string, checked: boolean) => {
    const next = rules.map((r) => (r.id === id ? { ...r, enabled: checked } : r))
    await persistRules(next)
  }

  const handleMoveRule = async (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= rules.length) return
    const next = [...rules]
    const [removed] = next.splice(index, 1)
    next.splice(target, 0, removed)
    await persistRules(next)
  }

  const handleDeleteRule = async (id: string) => {
    const next = rules.filter((r) => r.id !== id)
    await persistRules(next)
  }

  const handleOpenProcessPicker = async () => {
    setProcessDialogOpen(true)
    setProcessLoading(true)
    try {
      const list = await getRunningProcesses()
      setProcesses(list)
    } catch (err) {
      showNotice.error(err)
    } finally {
      setProcessLoading(false)
    }
  }

  const handleAddProcessFromPicker = async (proc: RunningProcessInfo) => {
    const exists = rules.some(
      (r) => r.process_name.toLowerCase() === proc.name.toLowerCase(),
    )
    if (exists) {
      showNotice.info(`规则中已存在 ${proc.name}`)
      return
    }
    const newRule: IAppProxyRule = {
      id: nanoid(8),
      process_name: proc.name,
      exe_path: proc.exe_path ?? null,
      action: 'PROXY',
      protocol: 'BOTH',
      enabled: true,
      note: proc.name,
    }
    await persistRules([...rules, newRule])
    showNotice.success(`已添加 ${proc.name}`)
  }

  const handleSelectExe = async () => {
    try {
      const selected = await openFileDialog({
        multiple: true,
        filters: [{ name: '可执行文件', extensions: ['exe'] }],
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      const additions: IAppProxyRule[] = []
      for (const p of paths) {
        const name = extractFileName(p)
        const dup =
          rules.some((r) => r.process_name.toLowerCase() === name.toLowerCase()) ||
          additions.some(
            (r) => r.process_name.toLowerCase() === name.toLowerCase(),
          )
        if (!dup) {
          additions.push({
            id: nanoid(8),
            process_name: name,
            exe_path: p,
            action: 'PROXY',
            protocol: 'BOTH',
            enabled: true,
            note: name,
          })
        }
      }
      if (additions.length > 0) {
        await persistRules([...rules, ...additions])
        showNotice.success(`已添加 ${additions.length} 个应用`)
      }
    } catch (err) {
      showNotice.error(err)
    }
  }

  const openAddDialog = () => {
    setEditingRuleId(null)
    setFormProcessName('')
    setFormExePath('')
    setFormAction('PROXY')
    setFormProtocol('BOTH')
    setFormNote('')
    setRuleDialogOpen(true)
  }

  const openEditDialog = (rule: IAppProxyRule) => {
    setEditingRuleId(rule.id)
    setFormProcessName(rule.process_name)
    setFormExePath(rule.exe_path ?? '')
    setFormAction(
      (rule.action?.toUpperCase() as 'PROXY' | 'DIRECT' | 'BLOCK') || 'PROXY',
    )
    setFormProtocol(
      (rule.protocol?.toUpperCase() as 'BOTH' | 'TCP' | 'UDP') || 'BOTH',
    )
    setFormNote(rule.note ?? '')
    setRuleDialogOpen(true)
  }

  const handleSaveRuleForm = async () => {
    const name = formProcessName.trim()
    if (!name) {
      showNotice.error('请输入进程名称（例如 game.exe）')
      return
    }
    if (editingRuleId) {
      const next = rules.map((r) =>
        r.id === editingRuleId
          ? {
              ...r,
              process_name: name,
              exe_path: formExePath.trim() || null,
              action: formAction,
              protocol: formProtocol,
              note: formNote.trim() || name,
            }
          : r,
      )
      await persistRules(next)
    } else {
      const next: IAppProxyRule = {
        id: nanoid(8),
        process_name: name,
        exe_path: formExePath.trim() || null,
        action: formAction,
        protocol: formProtocol,
        enabled: true,
        note: formNote.trim() || name,
      }
      await persistRules([...rules, next])
    }
    setRuleDialogOpen(false)
  }

  const handleToggleOsd = async (
    kind: 'global' | 'window',
    checked: boolean,
  ) => {
    try {
      const nextGlobal = kind === 'global' ? checked : globalOsd
      const nextWindow = kind === 'window' ? checked : windowOsd
      await setAppProxyOsd(nextGlobal, nextWindow)
      mutateVerge((prev) =>
        prev
          ? {
              ...prev,
              app_proxy_global_osd: nextGlobal,
              app_proxy_window_osd: nextWindow,
            }
          : prev,
      )
    } catch (err) {
      showNotice.error(err)
    }
  }

  const handleRefresh = async () => {
    setLoading(true)
    await fetchStatus()
    setLoading(false)
  }

  const filteredProcesses = useMemo(() => {
    const q = processSearch.trim().toLowerCase()
    if (!q) return processes
    return processes.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.exe_path?.toLowerCase().includes(q) ?? false),
    )
  }, [processes, processSearch])

  const isRunning = Boolean(status?.running)
  const cardBg = theme.palette.background.paper
  const subCardBg = alpha(theme.palette.action.hover, 0.04)

  return (
    <BasePage
      title="应用代理"
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Chip
            size="small"
            label={isRunning ? '运行中' : '已停止'}
            sx={{
              fontWeight: 600,
              fontSize: 12,
              bgcolor: isRunning
                ? alpha(theme.palette.success.main, 0.14)
                : alpha(theme.palette.text.secondary, 0.12),
              color: isRunning
                ? theme.palette.success.main
                : theme.palette.text.secondary,
            }}
          />
          <Tooltip title="刷新状态">
            <IconButton size="small" onClick={handleRefresh} disabled={loading}>
              <RefreshRounded fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="OSD 与代理设置">
            <IconButton size="small" onClick={() => setOsdDialogOpen(true)}>
              <TuneRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      }
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* 顶部双栏卡片：应用代理主控 + OSD 设置 */}
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            gap: 2,
          }}
        >
          {/* 左侧：应用代理总开关与实时统计 */}
          <Paper
            elevation={0}
            sx={{
              p: 2,
              borderRadius: 2.5,
              bgcolor: cardBg,
              border: `1px solid ${theme.palette.divider}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 1.5,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                {isRunning ? (
                  <PlayCircleOutlineRounded
                    sx={{ color: theme.palette.success.main, fontSize: 28 }}
                  />
                ) : (
                  <StopCircleOutlined
                    sx={{ color: theme.palette.text.secondary, fontSize: 28 }}
                  />
                )}
                <Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    应用代理
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                    <Box
                      sx={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        bgcolor: isRunning
                          ? theme.palette.error.main
                          : theme.palette.text.disabled,
                      }}
                    />
                    <Typography variant="caption" color="text.secondary">
                      {activeProxyName}
                    </Typography>
                  </Box>
                </Box>
              </Box>
              <Switch
                checked={enabled}
                disabled={syncing}
                onChange={(_, checked) => void handleToggleMaster(checked)}
              />
            </Box>

            {/* 三列统计小卡片 */}
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 1,
              }}
            >
              <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: subCardBg }}>
                <Typography
                  variant="caption"
                  sx={{ color: theme.palette.info.main, fontWeight: 600 }}
                >
                  ↓ {formatSpeed(status?.total_rx_speed)}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.25 }}>
                  {formatBytes(status?.total_rx_bytes)}
                </Typography>
              </Box>

              <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: subCardBg }}>
                <Typography
                  variant="caption"
                  sx={{ color: theme.palette.secondary.main, fontWeight: 600 }}
                >
                  ↑ {formatSpeed(status?.total_tx_speed)}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.25 }}>
                  {formatBytes(status?.total_tx_bytes)}
                </Typography>
              </Box>

              <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: subCardBg }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontWeight: 600 }}
                >
                  连接数 {status?.total_connections ?? 0}
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ fontWeight: 600, mt: 0.25 }}
                >
                  {status?.proxy_port ? `:${status.proxy_port}` : 'N/A'}
                </Typography>
              </Box>
            </Box>
          </Paper>

          {/* 右侧：OSD 设置卡片 */}
          <Paper
            elevation={0}
            sx={{
              p: 2,
              borderRadius: 2.5,
              bgcolor: cardBg,
              border: `1px solid ${theme.palette.divider}`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 1.25,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <LayersOutlined
                  sx={{ color: theme.palette.primary.main, fontSize: 20 }}
                />
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  OSD 设置
                </Typography>
              </Box>
              <Button
                size="small"
                variant="outlined"
                startIcon={<TuneRounded fontSize="small" />}
                onClick={() => setOsdDialogOpen(true)}
                sx={{ borderRadius: 1.5, textTransform: 'none' }}
              >
                编辑
              </Button>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  px: 1.5,
                  py: 0.75,
                  borderRadius: 2,
                  bgcolor: subCardBg,
                }}
              >
                <Typography variant="body2">全局流量 OSD</Typography>
                <Switch
                  size="small"
                  checked={globalOsd}
                  onChange={(_, c) => void handleToggleOsd('global', c)}
                />
              </Box>

              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  px: 1.5,
                  py: 0.75,
                  borderRadius: 2,
                  bgcolor: subCardBg,
                }}
              >
                <Typography variant="body2">应用窗口 OSD</Typography>
                <Switch
                  size="small"
                  checked={windowOsd}
                  onChange={(_, c) => void handleToggleOsd('window', c)}
                />
              </Box>
            </Box>
          </Paper>
        </Box>

        {/* 运行错误信息提示（如有） */}
        {status?.error && (
          <Paper
            elevation={0}
            sx={{
              px: 2,
              py: 1,
              borderRadius: 2,
              bgcolor: alpha(theme.palette.error.main, 0.1),
              border: `1px solid ${alpha(theme.palette.error.main, 0.3)}`,
            }}
          >
            <Typography variant="caption" color="error">
              ProxyBridge 状态异常：{status.error}
            </Typography>
          </Paper>
        )}

        {/* 应用代理列表操作栏 */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <AppsOutlined
              sx={{ color: theme.palette.primary.main, fontSize: 20 }}
            />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              应用代理
            </Typography>
            <Chip
              size="small"
              label={rules.length}
              sx={{ height: 20, fontSize: 12, fontWeight: 600 }}
            />
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<AppsOutlined fontSize="small" />}
              onClick={() => void handleOpenProcessPicker()}
              sx={{ borderRadius: 1.5, textTransform: 'none', boxShadow: 'none' }}
            >
              运行中的进程
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<FolderOpenOutlined fontSize="small" />}
              onClick={() => void handleSelectExe()}
              sx={{ borderRadius: 1.5, textTransform: 'none' }}
            >
              选择 EXE
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddRounded fontSize="small" />}
              onClick={openAddDialog}
              sx={{ borderRadius: 1.5, textTransform: 'none' }}
            >
              手动添加
            </Button>
          </Box>
        </Box>

        {/* 应用代理规则列表 */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {rules.length === 0 ? (
            <Paper
              elevation={0}
              sx={{
                p: 4,
                borderRadius: 2.5,
                bgcolor: cardBg,
                border: `1px solid ${theme.palette.divider}`,
                textAlign: 'center',
              }}
            >
              <Typography variant="body2" color="text.secondary">
                暂无应用代理规则，可点击上方「运行中的进程」、「选择 EXE」或「手动添加」来强制指定软件走代理。
              </Typography>
            </Paper>
          ) : (
            rules.map((rule, index) => {
              const st = ruleStatsMap.get(rule.id)
              const actionUpper = (rule.action || 'PROXY').toUpperCase()
              const actionColor =
                actionUpper === 'BLOCK'
                  ? theme.palette.error.main
                  : actionUpper === 'DIRECT'
                    ? theme.palette.success.main
                    : theme.palette.primary.main
              const activeConns = st?.connections ?? 0

              return (
                <Paper
                  key={rule.id}
                  elevation={0}
                  sx={{
                    px: 2,
                    py: 1.25,
                    borderRadius: 2.5,
                    bgcolor: cardBg,
                    border: `1px solid ${theme.palette.divider}`,
                    display: 'grid',
                    gridTemplateColumns: {
                      xs: '1fr',
                      md: 'minmax(200px, 1.4fr) 110px 110px 100px auto',
                    },
                    alignItems: 'center',
                    gap: 1.5,
                  }}
                >
                  {/* 左侧图标与名称 */}
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1.5,
                      minWidth: 0,
                    }}
                  >
                    <Box
                      sx={{
                        width: 34,
                        height: 34,
                        borderRadius: 2,
                        bgcolor: alpha(theme.palette.primary.main, 0.1),
                        color: theme.palette.primary.main,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <AppsOutlined fontSize="small" />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.75,
                          flexWrap: 'wrap',
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                          {rule.process_name}
                        </Typography>
                        <Chip
                          size="small"
                          label={actionUpper}
                          sx={{
                            height: 18,
                            fontSize: 10,
                            fontWeight: 700,
                            bgcolor: alpha(actionColor, 0.14),
                            color: actionColor,
                          }}
                        />
                      </Box>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        noWrap
                        sx={{ display: 'block' }}
                      >
                        {rule.note || rule.exe_path || rule.process_name}
                      </Typography>
                    </Box>
                  </Box>

                  {/* 下载速率 / 累计 */}
                  <Box>
                    <Typography
                      variant="caption"
                      sx={{
                        color: theme.palette.info.main,
                        fontWeight: 600,
                        display: 'block',
                      }}
                    >
                      ↓ {formatSpeed(st?.rx_speed)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatBytes(st?.rx_bytes)}
                    </Typography>
                  </Box>

                  {/* 上传速率 / 累计 */}
                  <Box>
                    <Typography
                      variant="caption"
                      sx={{
                        color: theme.palette.secondary.main,
                        fontWeight: 600,
                        display: 'block',
                      }}
                    >
                      ↑ {formatSpeed(st?.tx_speed)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatBytes(st?.tx_bytes)}
                    </Typography>
                  </Box>

                  {/* 状态 / 连接数 */}
                  <Box>
                    <Box
                      sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
                    >
                      <Box
                        sx={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          bgcolor:
                            activeConns > 0
                              ? theme.palette.success.main
                              : theme.palette.text.disabled,
                        }}
                      />
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>
                        {activeConns > 0 ? '代理中' : 'N/A'}
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      连接数 {activeConns}
                    </Typography>
                  </Box>

                  {/* 操作按钮组 */}
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: 0.25,
                    }}
                  >
                    <IconButton
                      size="small"
                      disabled={index === 0 || syncing}
                      onClick={() => void handleMoveRule(index, -1)}
                    >
                      <ArrowUpwardRounded fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={index === rules.length - 1 || syncing}
                      onClick={() => void handleMoveRule(index, 1)}
                    >
                      <ArrowDownwardRounded fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      onClick={() => openEditDialog(rule)}
                    >
                      <EditOutlined fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={syncing}
                      onClick={() => void handleDeleteRule(rule.id)}
                    >
                      <DeleteOutlineRounded fontSize="small" />
                    </IconButton>
                    <Switch
                      size="small"
                      checked={rule.enabled}
                      disabled={syncing}
                      onChange={(_, checked) =>
                        void handleToggleRule(rule.id, checked)
                      }
                    />
                  </Box>
                </Paper>
              )
            })
          )}
        </Box>
      </Box>

      {/* 悬浮 OSD 预览条（当启用全局流量 OSD 或应用窗口 OSD 时显示） */}
      {(globalOsd || windowOsd) && (
        <Paper
          elevation={4}
          sx={{
            position: 'fixed',
            right: 20,
            bottom: 20,
            zIndex: 1300,
            px: 1.75,
            py: 1,
            borderRadius: 2,
            backdropFilter: 'blur(10px)',
            bgcolor: alpha(theme.palette.background.paper, 0.88),
            border: `1px solid ${theme.palette.divider}`,
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
          }}
        >
          <Box
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: isRunning
                ? theme.palette.success.main
                : theme.palette.text.disabled,
            }}
          />
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            {globalOsd ? '全局 OSD' : '应用 OSD'}
          </Typography>
          <Typography variant="caption" color="info.main" sx={{ fontWeight: 600 }}>
            ↓ {formatSpeed(status?.total_rx_speed)}
          </Typography>
          <Typography variant="caption" color="secondary.main" sx={{ fontWeight: 600 }}>
            ↑ {formatSpeed(status?.total_tx_speed)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            连接 {status?.total_connections ?? 0}
          </Typography>
        </Paper>
      )}

      {/* 弹窗 1：运行中的进程选择器 */}
      <Dialog
        open={processDialogOpen}
        onClose={() => setProcessDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>选择运行中的进程</DialogTitle>
        <DialogContent dividers>
          <TextField
            fullWidth
            size="small"
            placeholder="搜索进程名或路径..."
            value={processSearch}
            onChange={(e) => setProcessSearch(e.target.value)}
            sx={{ mb: 1.5 }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          {processLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={28} />
            </Box>
          ) : (
            <List dense sx={{ maxHeight: 360, overflow: 'auto' }}>
              {filteredProcesses.map((proc) => {
                const added = rules.some(
                  (r) =>
                    r.process_name.toLowerCase() === proc.name.toLowerCase(),
                )
                return (
                  <ListItemButton
                    key={`${proc.pid}-${proc.name}`}
                    disabled={added}
                    onClick={() => void handleAddProcessFromPicker(proc)}
                    sx={{ borderRadius: 1.5 }}
                  >
                    <ListItemText
                      primary={`${proc.name} (PID: ${proc.pid})`}
                      secondary={proc.exe_path || '系统进程'}
                      slotProps={{ secondary: { noWrap: true } }}
                    />
                    <Chip
                      size="small"
                      label={added ? '已添加' : '添加'}
                      color={added ? 'default' : 'primary'}
                      variant={added ? 'outlined' : 'filled'}
                    />
                  </ListItemButton>
                )
              })}
            </List>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setProcessDialogOpen(false)}>关闭</Button>
        </DialogActions>
      </Dialog>

      {/* 弹窗 2：手动添加 / 编辑规则 */}
      <Dialog
        open={ruleDialogOpen}
        onClose={() => setRuleDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{editingRuleId ? '编辑应用规则' : '添加应用规则'}</DialogTitle>
        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            pt: '12px !important',
          }}
        >
          <TextField
            label="进程名称"
            placeholder="例如 DMMGamePlayer.exe"
            size="small"
            fullWidth
            value={formProcessName}
            onChange={(e) => setFormProcessName(e.target.value)}
          />
          <TextField
            label="可执行文件路径（可选）"
            size="small"
            fullWidth
            value={formExePath}
            onChange={(e) => setFormExePath(e.target.value)}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>动作</InputLabel>
              <Select
                label="动作"
                value={formAction}
                onChange={(e) =>
                  setFormAction(
                    e.target.value as 'PROXY' | 'DIRECT' | 'BLOCK',
                  )
                }
              >
                <MenuItem value="PROXY">PROXY（走代理）</MenuItem>
                <MenuItem value="DIRECT">DIRECT（直连）</MenuItem>
                <MenuItem value="BLOCK">BLOCK（拦截）</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" fullWidth>
              <InputLabel>协议</InputLabel>
              <Select
                label="协议"
                value={formProtocol}
                onChange={(e) =>
                  setFormProtocol(e.target.value as 'BOTH' | 'TCP' | 'UDP')
                }
              >
                <MenuItem value="BOTH">TCP + UDP</MenuItem>
                <MenuItem value="TCP">仅 TCP</MenuItem>
                <MenuItem value="UDP">仅 UDP</MenuItem>
              </Select>
            </FormControl>
          </Box>
          <TextField
            label="备注"
            size="small"
            fullWidth
            value={formNote}
            onChange={(e) => setFormNote(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRuleDialogOpen(false)}>取消</Button>
          <Button
            variant="contained"
            disabled={syncing}
            onClick={() => void handleSaveRuleForm()}
          >
            保存
          </Button>
        </DialogActions>
      </Dialog>

      {/* 弹窗 3：OSD 设置说明 */}
      <Dialog
        open={osdDialogOpen}
        onClose={() => setOsdDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>OSD 悬浮窗设置</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            开启后将在界面右下角显示实时上下行速率与活跃连接数，方便在切换或运行应用时监控 ProxyBridge 代理流量。
          </Typography>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Typography variant="body2">全局流量 OSD</Typography>
            <Switch
              checked={globalOsd}
              onChange={(_, c) => void handleToggleOsd('global', c)}
            />
          </Box>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Typography variant="body2">应用窗口 OSD</Typography>
            <Switch
              checked={windowOsd}
              onChange={(_, c) => void handleToggleOsd('window', c)}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOsdDialogOpen(false)}>完成</Button>
        </DialogActions>
      </Dialog>
    </BasePage>
  )
}

export default AppProxyPage
