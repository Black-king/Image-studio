import {useEffect, useMemo, useRef, useState} from 'react';
import {Layout, LayoutContent, LayoutHeader, HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {TextInput} from '@astryxdesign/core/TextInput';
import {InputGroup} from '@astryxdesign/core/InputGroup';
import {TextArea} from '@astryxdesign/core/TextArea';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';

import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Grid} from '@astryxdesign/core/Grid';
import {Card} from '@astryxdesign/core/Card';
import {Section} from '@astryxdesign/core/Section';
import {Divider} from '@astryxdesign/core/Divider';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {List, ListItem} from '@astryxdesign/core/List';
import {Badge} from '@astryxdesign/core/Badge';
import {Icon} from '@astryxdesign/core/Icon';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import {Lightbox} from '@astryxdesign/core/Lightbox';
import {BottomSheet} from '@astryxdesign/core/BottomSheet';

import {
  Cog6ToothIcon as SettingsIcon,
  EyeIcon,
  EyeSlashIcon,
  SparklesIcon,
  TrashIcon,
  ClockIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  AdjustmentsHorizontalIcon,
} from '@heroicons/react/24/outline';
import {
  clampCount,
  compressImage,
  DEFAULT_CONFIG,
  detectModels,
  formatBytes,
  friendlyError,
  loadConfig,
  loadHistory,
  normalizeConfig,
  persistConfig,
  saveHistory,
  saveImage,
  runGeneration,
  uid,
} from './api.js';
import {
  RATIO_PRESETS,
  SIZE_TIERS,
  QUALITY_OPTIONS,
  ratioDimensions,
  clampDimension,
  estimatedProgress,
  parseRatio,
} from './sizes.js';

const PROMPT_PLACEHOLDERS = {
  text: '例如：一只戴着宇航员头盔的橘猫，坐在月球表面，电影感光影，高细节，无文字',
  image: '例如：保持参考图主体与构图，改成月球基地场景，增强真实材质和柔和边缘光',
};

export default function EditorPage() {
  const initialConfig = useMemo(() => loadConfig(), []);
  const [config, setConfig] = useState(initialConfig);
  const [modelOptions, setModelOptions] = useState([initialConfig.model || DEFAULT_CONFIG.model]);
  const [isDetecting, setIsDetecting] = useState(false);
  const [modelStatus, setModelStatus] = useState(undefined);
  const [isSecretVisible, setIsSecretVisible] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(!initialConfig.apiKey);

  const [mode, setMode] = useState('text');
  const [textPrompt, setTextPrompt] = useState('');
  const [imagePrompt, setImagePrompt] = useState('');
  const [references, setReferences] = useState([]);
  const [isCompressing, setIsCompressing] = useState(true);

  const [sizeTier, setSizeTier] = useState('4k');
  const [ratio, setRatio] = useState('16:9');
  const [width, setWidth] = useState(3840);
  const [height, setHeight] = useState(2160);
  const [isCustomRatioOpen, setIsCustomRatioOpen] = useState(false);
  const [customRatioInput, setCustomRatioInput] = useState('');
  const [count, setCount] = useState(1);
  const [quality, setQuality] = useState('high');

  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(null);
  const [status, setStatus] = useState('准备就绪');
  const [results, setResults] = useState([]);
  const [history, setHistory] = useState(() => loadHistory());
  const [notice, setNotice] = useState(null);
  const [viewer, setViewer] = useState(null);

  const progressTimer = useRef(null);

  const isPresetRatio = RATIO_PRESETS.includes(ratio);
  const canPickModel = modelOptions.length > 1;
  // Phones (the WebView case) get sheet-style pickers; desktop keeps popovers.
  const isCoarsePointer =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  // FileInput is controlled; it keeps no files of its own, so it always reads
  // empty and the thumbnail grid above is the single source of truth.
  const referenceFiles = null;
  const parsedCustomRatio = parseRatio(customRatioInput);
  const customRatioStatus = customRatioInput.trim()
    ? parsedCustomRatio
      ? {type: 'success', message: `按 ${parsedCustomRatio.label} 生成`}
      : {type: 'error', message: '请输入如 2:3、16:9 或 2.35 的比例（1:21 ~ 21:1）'}
    : undefined;
  const size = `${clampDimension(width)}x${clampDimension(height)}`;
  const prompt = mode === 'text' ? textPrompt : imagePrompt;
  const savedConfig = useMemo(() => normalizeConfig(config), [config]);

  useEffect(() => () => clearInterval(progressTimer.current), []);

  function notify(body, type = 'info') {
    setNotice({body, type, id: Date.now()});
  }

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  function updateSize(nextRatio, nextTier) {
    const dimensions = ratioDimensions(nextRatio, nextTier);
    setRatio(nextRatio);
    setSizeTier(nextTier);
    setWidth(dimensions.width);
    setHeight(dimensions.height);
  }

  function openCustomRatio() {
    setCustomRatioInput(isPresetRatio ? '' : ratio);
    setIsCustomRatioOpen(true);
  }

  function applyCustomRatio() {
    if (!parsedCustomRatio) return;
    updateSize(parsedCustomRatio.label, sizeTier);
    setIsCustomRatioOpen(false);
    notify(`比例已设为 ${parsedCustomRatio.label}`);
  }

  function saveConfig() {
    const next = normalizeConfig(config);
    persistConfig(next);
    setConfig(next);
    return next;
  }

  // Saving from the sheet also closes it: the user expects the dialog to be
  // done with once the config is committed.
  function handleSaveConfig() {
    saveConfig();
    setIsSettingsOpen(false);
    notify('配置已保存到手机本地');
  }

  async function handleDetectModels() {
    const next = normalizeConfig(config);
    if (!next.apiKey) {
      setModelStatus({type: 'error', message: '请先填写 API 密钥'});
      return;
    }
    setIsDetecting(true);
    setModelStatus(undefined);
    try {
      const models = await detectModels(next);
      if (!models.length) {
        setModelStatus({type: 'warning', message: '接口未返回模型，保留当前模型'});
        return;
      }
      const current = config.model;
      const nextOptions = models.includes(current) ? models : [current, ...models];
      setModelOptions(nextOptions);
      setConfig({...config, model: models.includes(current) ? current : models[0]});
      setModelStatus({type: 'success', message: `已检测到 ${models.length} 个可用模型，可在上方下拉选择`});
    } catch (error) {
      setModelStatus({type: 'error', message: error.message || '模型检测失败'});
    } finally {
      setIsDetecting(false);
    }
  }

  async function handleFiles(fileList) {
    const files = [...(fileList || [])].filter(file => file.type.startsWith('image/'));
    if (!files.length) return;
    const next = [];
    for (const file of files) {
      const prepared = isCompressing ? await compressImage(file) : file;
      next.push({id: uid(), file: prepared, originalFile: file, url: URL.createObjectURL(prepared)});
    }
    setReferences(prev => [...prev, ...next]);
  }

  // FileInput is controlled: it hands over the picked/dropped files once, and
  // we immediately feed them through the same compression path.
  function handleFileInputChange(files) {
    if (!files) return;
    handleFiles(Array.isArray(files) ? files : [files]);
  }

  function clearReferences() {
    setReferences(prev => {
      prev.forEach(item => URL.revokeObjectURL(item.url));
      return [];
    });
  }

  function removeReference(id) {
    setReferences(prev => {
      const target = prev.find(item => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter(item => item.id !== id);
    });
  }

  function startProgress(label, detail, { isBatched = false } = {}) {
    clearInterval(progressTimer.current);
    setProgress({label: '准备请求', percent: 4, detail});
    // Batched runs are driven by settled-request events; a time estimate would
    // race with them and report the wrong percentage.
    if (isBatched) return;
    const startedAt = performance.now();
    const tick = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      setProgress(prev => {
        if (!prev) return prev;
        const next = Math.max(prev.percent, Math.round(estimatedProgress(elapsed)));
        const isQueued = elapsed < 8;
        return isQueued
          ? {...prev, label, percent: next, detail: '正在上传图片和参数。'}
          : {...prev, label: '等待上游生成', percent: next, detail: `上游正在处理，已等待 ${Math.floor(elapsed)}s。`};
      });
    };
    progressTimer.current = setInterval(tick, 1000);
  }

  async function handleGenerate() {
    if (!savedConfig.apiKey) {
      setIsSettingsOpen(true);
      notify('请先在设置中填写 API 密钥');
      return;
    }
    if (!prompt.trim()) {
      notify(mode === 'text' ? '请填写文生图提示词' : '请填写图生图提示词');
      return;
    }
    if (mode === 'image' && !references.length) {
      notify('图生图需要至少一张参考图');
      return;
    }

    const request = {
      mode,
      baseUrl: savedConfig.baseUrl,
      apiKey: savedConfig.apiKey,
      model: savedConfig.model,
      prompt: prompt.trim(),
      size,
      n: clampCount(count),
      quality,
      outputFormat: 'png',
    };
    const started = performance.now();
    setIsGenerating(true);
    setResults([]);
    setStatus('生成中，请保持页面打开');
    startProgress(
      request.n > 1 ? `并行生成 0/${request.n}` : mode === 'image' ? '上传参考图' : '提交生成任务',
      request.n > 1
        ? `已并行提交 ${request.n} 个单张请求，完成一张显示一张。`
        : `正在提交${mode === 'image' ? '图生图' : '文生图'}任务。`,
      {isBatched: request.n > 1},
    );

    try {
      const result = await runGeneration(request, references, ({ settled, total, images }) => {
        const percent = Math.round((settled / total) * 100);
        setProgress({
          label: `并行生成 ${settled}/${total}`,
          percent,
          detail: `已完成 ${settled}/${total}${images ? `，已拿到 ${images} 张` : ''}。`,
        });
      });
      const generated = result.images;
      if (!generated.length) throw new Error('接口响应中没有图片数据');
      const durationMs = Math.round(performance.now() - started);
      const failed = result.failed || 0;
      setResults(generated);
      setProgress({
        label: failed ? '部分完成' : '生成完成',
        percent: 100,
        detail: `共 ${generated.length} 张，用时 ${(durationMs / 1000).toFixed(1)}s${failed ? `（${failed} 张失败）` : ''}。`,
        isError: false,
      });
      setStatus(failed ? `完成 ${generated.length} 张，${failed} 张失败` : `生成完成，用时 ${(durationMs / 1000).toFixed(1)}s`);
      const nextHistory = [
        {
          id: uid(),
          createdAt: new Date().toISOString(),
          status: 'success',
          mode: request.mode,
          prompt: request.prompt,
          size: request.size,
          quality: request.quality,
          durationMs,
          images: generated,
        },
        ...history,
      ].slice(0, 80);
      setHistory(nextHistory);
      saveHistory(nextHistory);
      notify('生成完成');
    } catch (error) {
      const message = friendlyError(error);
      setProgress({label: '生成失败', percent: 100, detail: message, isError: true});
      setStatus(message);
      const nextHistory = [
        {
          id: uid(),
          createdAt: new Date().toISOString(),
          status: 'failed',
          mode: request.mode,
          prompt: request.prompt,
          size: request.size,
          quality: request.quality,
          durationMs: Math.round(performance.now() - started),
          error: message,
          images: [],
        },
        ...history,
      ].slice(0, 80);
      setHistory(nextHistory);
      saveHistory(nextHistory);
      notify(message);
    } finally {
      clearInterval(progressTimer.current);
      setIsGenerating(false);
    }
  }

  function handleSave(image) {
    if (saveImage(image)) notify('已发起保存');
  }

  function handleClearHistory() {
    setHistory([]);
    saveHistory([]);
    notify('历史已清空');
  }

  return (
    <>
      <Layout
        height="fill"
        contentWidth={720}
        padding={2}
        header={
          <LayoutHeader>
            <HStack vAlign="center" gap={3}>
              <StackItem size="fill">
                {/* The page title stays the single h1 for assistive tech, drawn as
                    the small studio label the compact header needs. */}
                <Heading level={1} weight="normal" color="secondary">
                  <Text type="label" color="secondary">
                    Image Studio
                  </Text>
                </Heading>
              </StackItem>
              <IconButton
                label="设置"
                icon={<SettingsIcon />}
                variant="secondary"
                onClick={() => setIsSettingsOpen(true)}
              />
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={2}>
            <VStack gap={4}>
              {/* -------- Mode + prompt -------- */}
              <VStack gap={3}>
                <SegmentedControl value={mode} onChange={setMode} label="生成模式" layout="fill">
                  <SegmentedControlItem value="text" label="文生图" />
                  <SegmentedControlItem value="image" label="图生图" />
                </SegmentedControl>

                {mode === 'image' && (
                  <VStack gap={3}>
                    <FileInput
                      label="参考图"
                      value={referenceFiles}
                      onChange={handleFileInputChange}
                      accept="image/*"
                      isMultiple
                      mode="dropzone"
                      hasAutoFocus={false}
                      placeholder={references.length ? '点击或拖入图片继续添加' : '点击或拖入图片上传参考图'}
                      description={
                        references.length
                          ? `已选 ${references.length} 张，图生图会把这些图一起作为参考。`
                          : '支持 JPG / PNG / WebP，可多选；建议不超过 3 张。'
                      }
                    />

                    {references.length > 0 && (
                      <VStack gap={2}>
                        <Grid columns={{minWidth: 72, max: 6}} gap={2}>
                          {references.map(reference => (
                            <Thumbnail
                              key={reference.id}
                              src={reference.url}
                              alt={reference.originalFile?.name || '参考图'}
                              label={reference.originalFile?.name || '参考图'}
                              showRemoveOn="always"
                              onRemove={() => removeReference(reference.id)}
                              onClick={() =>
                                setViewer({src: reference.url, alt: reference.originalFile?.name || '参考图'})
                              }
                            />
                          ))}
                        </Grid>
                        <HStack hAlign="start">
                          <Button
                            label="清空参考图"
                            variant="ghost"
                            size="sm"
                            icon={<TrashIcon />}
                            onClick={clearReferences}
                          />
                        </HStack>
                      </VStack>
                    )}

                    <CheckboxInput
                      label="参考图压缩"
                      description="大图上传前压到 1600 像素长边，节省流量"
                      value={isCompressing}
                      onChange={setIsCompressing}
                    />
                  </VStack>
                )}

                <TextArea
                  label="提示词"
                  value={prompt}
                  onChange={mode === 'text' ? setTextPrompt : setImagePrompt}
                  placeholder={PROMPT_PLACEHOLDERS[mode]}
                  rows={mode === 'text' ? 6 : 5}
                  description={`${prompt.length} 字`}
                />
              </VStack>

              {/* -------- Size -------- */}
              <Section padding={0} dividers={['top']}>
                <VStack gap={4} paddingBlock={4}>
                  <VStack gap={2}>
                    <Text type="label">尺寸</Text>
                    <SegmentedControl
                      value={sizeTier}
                      onChange={tier => updateSize(isPresetRatio ? ratio : '16:9', tier)}
                      label="尺寸档位"
                      layout="fill">
                      {SIZE_TIERS.map(entry => (
                        <SegmentedControlItem key={entry.tier} value={entry.tier} label={entry.label} />
                      ))}
                    </SegmentedControl>
                  </VStack>

                  <VStack gap={2}>
                    <Text type="label">比例</Text>
                    <HStack gap={1} wrap="wrap">
                      {RATIO_PRESETS.map(option => (
                        <Button
                          key={option}
                          label={option}
                          size="sm"
                          variant={ratio === option ? 'primary' : 'secondary'}
                          onClick={() => updateSize(option, sizeTier)}
                        />
                      ))}
                      <Button
                        label={isPresetRatio ? '自定义' : ratio}
                        size="sm"
                        variant={isPresetRatio ? 'ghost' : 'primary'}
                        icon={isPresetRatio ? undefined : <AdjustmentsHorizontalIcon />}
                        onClick={openCustomRatio}
                      />
                    </HStack>
                  </VStack>
                </VStack>
              </Section>

              {/* -------- Quantity + quality -------- */}
              <Section padding={0} dividers={['top']}>
                <VStack gap={4} paddingBlock={4}>
                  <VStack gap={2}>
                    <Text type="label">数量</Text>
                    <SegmentedControl
                      value={String(count)}
                      onChange={value => setCount(Number(value))}
                      label="生成数量"
                      layout="fill">
                      {['1', '2', '3', '4'].map(value => (
                        <SegmentedControlItem key={value} value={value} label={value} />
                      ))}
                    </SegmentedControl>
                  </VStack>

                  <VStack gap={2}>
                    <Text type="label">质量</Text>
                    <SegmentedControl value={quality} onChange={setQuality} label="质量" layout="fill">
                      {QUALITY_OPTIONS.map(option => (
                        <SegmentedControlItem key={option.value} value={option.value} label={option.label} />
                      ))}
                    </SegmentedControl>
                  </VStack>
                </VStack>
              </Section>

              {/* -------- Action + progress -------- */}
              <VStack gap={2}>
                <Button
                  label="开始生成"
                  variant="primary"
                  size="lg"
                  width="100%"
                  icon={<SparklesIcon />}
                  isLoading={isGenerating}
                  onClick={handleGenerate}
                />
                {progress ? (
                  <Card variant="muted">
                    <VStack gap={2}>
                      <HStack gap={2} vAlign="center">
                        <StackItem size="fill">
                          <Text type="label">{progress.label}</Text>
                        </StackItem>
                        <Text type="supporting" hasTabularNumbers>
                          {progress.percent}%
                        </Text>
                      </HStack>
                      <ProgressBar
                        label={progress.label}
                        isLabelHidden
                        value={progress.percent}
                        isIndeterminate={isGenerating}
                        variant={progress.isError ? 'error' : 'accent'}
                      />
                      <Text type="supporting">{progress.detail}</Text>
                    </VStack>
                  </Card>
                ) : (
                  <Text type="supporting">{status}</Text>
                )}
              </VStack>

              {results.length > 0 && (
                <VStack gap={3} paddingBlockStart={2}>
                  <Heading level={2}>本次结果</Heading>
                  <VStack gap={3}>
                    {results.map((image, index) => (
                      <Card key={`${image.filename}-${index}`} padding={0}>
                        <VStack gap={0}>
                          {/* Astryx has no image primitive; the media sits edge-to-edge
                              and the caption row below carries the actions. */}
                          <img
                            src={image.url}
                            alt={`生成结果 ${index + 1}`}
                            className="studio-image"
                            onClick={() => setViewer(image)}
                          />
                          <HStack gap={2} vAlign="center" paddingBlock={2} paddingInline={3}>
                            <StackItem size="fill">
                              <Text type="supporting">{formatBytes(image.sizeBytes)}</Text>
                            </StackItem>
                            <Button label="预览" size="sm" variant="ghost" onClick={() => setViewer(image)} />
                            <Button label="保存" size="sm" onClick={() => handleSave(image)} />
                          </HStack>
                        </VStack>
                      </Card>
                    ))}
                  </VStack>
                </VStack>
              )}

              <Section padding={0} dividers={['top']}>
                <VStack gap={3} paddingBlock={4}>
                  <HStack gap={2} vAlign="center">
                    <StackItem size="fill">
                      <Heading level={2}>历史</Heading>
                    </StackItem>
                    {history.length > 0 && (
                      <Button label="清空" size="sm" variant="ghost" onClick={handleClearHistory} />
                    )}
                  </HStack>
                  {history.length === 0 ? (
                    <EmptyState
                      title="还没有生成历史"
                      description="生成成功的图片会自动保存在这里，点击缩略图可以放大查看。"
                      icon={<ClockIcon />}
                      isCompact
                    />
                  ) : (
                    <List hasDividers density="compact">
                      {history.map(entry => (
                        <ListItem
                          key={entry.id}
                          label={`${entry.mode === 'image' ? '图生图' : '文生图'} · ${entry.size || ''}`}
                          description={entry.error || entry.prompt || ''}
                          startContent={
                            entry.images?.[0] ? (
                              <Thumbnail
                                src={entry.images[0].url}
                                alt="历史图片"
                                onClick={() => setViewer(entry.images[0])}
                              />
                            ) : (
                              <Icon
                                icon={entry.status === 'success' ? CheckCircleIcon : ExclamationCircleIcon}
                                color={entry.status === 'success' ? 'success' : 'error'}
                              />
                            )
                          }
                          endContent={
                            <Badge
                              label={entry.status === 'success' ? '成功' : '失败'}
                              variant={entry.status === 'success' ? 'success' : 'error'}
                            />
                          }
                        />
                      ))}
                    </List>
                  )}
                </VStack>
              </Section>
            </VStack>
          </LayoutContent>
        }
        footer={
          // Pinned to the shell's bottom edge so feedback stays visible no matter
          // where the scrolling content is.
          notice ? (
            <VStack paddingInline={2} paddingBlock={2}>
              <Text
                as="p"
                role="status"
                aria-live="polite"
                className={notice.type === 'error' ? 'studio-notice studio-notice--error' : 'studio-notice'}>
                {notice.body}
              </Text>
            </VStack>
          ) : undefined
        }
      />

      {/* -------- Settings sheet -------- */}
      <BottomSheet
        isOpen={isSettingsOpen}
        onOpenChange={setIsSettingsOpen}
        label="连接设置"
        purpose="form"
        height="tall"
        padding={0}>
        <VStack gap={4} padding={4} paddingBlockEnd={2}>
          <TextInput
            label="API 地址"
            value={config.baseUrl}
            onChange={value => setConfig({...config, baseUrl: value})}
            placeholder={DEFAULT_CONFIG.baseUrl}
            autoComplete="off"
            autoCapitalize="off"
            inputMode="url"
            enterKeyHint="next"
            onEnter={handleDetectModels}
          />
          <InputGroup label="API 密钥">
            <TextInput
              label="API 密钥"
              isLabelHidden
              type={isSecretVisible ? 'text' : 'password'}
              value={config.apiKey}
              onChange={value => setConfig({...config, apiKey: value})}
              autoComplete="off"
              autoCapitalize="off"
              enterKeyHint="go"
              onEnter={handleDetectModels}
            />
            <IconButton
              label={isSecretVisible ? '隐藏密钥' : '显示密钥'}
              icon={isSecretVisible ? <EyeSlashIcon /> : <EyeIcon />}
              variant="ghost"
              onClick={() => setIsSecretVisible(value => !value)}
            />
          </InputGroup>

          <VStack gap={2}>
            {canPickModel ? (
              <Selector
                label="模型"
                options={modelOptions}
                value={config.model}
                onChange={value => value && setConfig({...config, model: value})}
                hasSearch={modelOptions.length > 8}
                searchPlaceholder="搜索模型..."
                placeholder="先检测模型"
                // On phones the anchored popover mis-positions itself inside the
                // Android WebView, so the list rises as the selector's own sheet
                // instead; wider screens keep the inline anchored list.
                presentation={isCoarsePointer ? 'bottom-sheet' : 'popover'}
                placement="below"
                description="检测后可在这里直接选择下拉列表中的模型"
                status={modelStatus}
              />
            ) : (
              <TextInput
                label="模型"
                value={config.model}
                onChange={value => setConfig({...config, model: value})}
                autoComplete="off"
                autoCapitalize="off"
                description="检测到可用模型后，这里会变成下拉选择"
                status={modelStatus}
              />
            )}
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                label="检测模型"
                variant="secondary"
                size="sm"
                isLoading={isDetecting}
                onClick={handleDetectModels}
              />
              {canPickModel && (
                <Text type="supporting">共 {modelOptions.length} 个可用模型</Text>
              )}
            </HStack>
          </VStack>

          <Text type="supporting">密钥与历史只保存在这台设备的本地存储里。</Text>
        </VStack>
        <VStack gap={2} paddingBlockStart={2}>
          <Button
            label="保存配置"
            variant="primary"
            size="lg"
            width="100%"
            onClick={handleSaveConfig}
          />
          <Button
            label="取消"
            variant="ghost"
            width="100%"
            onClick={() => setIsSettingsOpen(false)}
          />
        </VStack>
      </BottomSheet>

      {/* -------- Custom ratio sheet -------- */}
      <BottomSheet
        isOpen={isCustomRatioOpen}
        onOpenChange={setIsCustomRatioOpen}
        label="自定义比例"
        purpose="form"
        height="hug"
        padding={4}>
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={2}>自定义比例</Heading>
            <Text type="supporting">
              按输入的宽高比出图，{SIZE_TIERS.find(entry => entry.tier === sizeTier)?.label} 档会把长边放到对应像素。
            </Text>
          </VStack>

          <TextInput
            label="宽高比"
            value={customRatioInput}
            onChange={setCustomRatioInput}
            placeholder="例如 2:3、16:9、4:1 或 2.35"
            description="支持 16:9、16/9 或单个小数（等效 x:1）"
            status={customRatioStatus}
            hasAutoFocus
            inputMode="decimal"
            autoComplete="off"
            onEnter={() => {
              if (parsedCustomRatio) applyCustomRatio();
            }}
          />

          {parsedCustomRatio && (
            <Text type="supporting">
              预览：长边 {SIZE_TIERS.find(entry => entry.tier === sizeTier)?.base} px →{' '}
              {ratioDimensions(parsedCustomRatio.label, sizeTier).width} ×{' '}
              {ratioDimensions(parsedCustomRatio.label, sizeTier).height} px
            </Text>
          )}

          <HStack gap={2}>
            <Button
              label="取消"
              variant="secondary"
              size="lg"
              onClick={() => setIsCustomRatioOpen(false)}
            />
            <StackItem size="fill">
              <Button
                label="应用比例"
                variant="primary"
                size="lg"
                width="100%"
                isDisabled={!parsedCustomRatio}
                onClick={applyCustomRatio}
              />
            </StackItem>
          </HStack>
        </VStack>
      </BottomSheet>

      {viewer && (
        <Lightbox
          isOpen
          onOpenChange={open => {
            if (!open) setViewer(null);
          }}
          hasZoom
          media={{src: viewer.url, alt: viewer.filename || '生成图片'}}
        />
      )}
    </>
  );
}
