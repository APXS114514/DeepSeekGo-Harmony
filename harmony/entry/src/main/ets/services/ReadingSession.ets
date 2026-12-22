import { common, wantAgent, WantAgent } from '@kit.AbilityKit';
import { avSession } from '@kit.AVSessionKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

/** 本机及 API 朗读共用一个播控会话。锁屏上只显示通用标题，不暴露提问与回答。 */
export class ReadingSession {
  private readonly context: common.UIAbilityContext;
  private readonly emit: (message: string) => void;
  private token: string = '';
  private paused: boolean = false;
  private session: avSession.AVSession | null = null;
  private agent: WantAgent | null = null;
  private running: boolean = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(context: common.UIAbilityContext, emit: (message: string) => void) {
    this.context = context;
    this.emit = emit;
  }

  update(operation: string, token: string): void {
    if (!/^\d{1,16}$/.test(token)) {
      return;
    }
    if (operation === 'reading-start') {
      this.token = token;
    } else if (token !== this.token) {
      return;
    }
    if (operation === 'reading-end') {
      this.close();
      return;
    }
    this.paused = operation === 'reading-pause';
    // 异步销毁、申请长时任务不可并发，切换回答时先释放上一条的资源。
    this.queue = this.queue.then(() => this.sync(token, operation === 'reading-start')).catch(async () => {
      hilog.warn(0x0000, 'PocketChat', 'Reading session unavailable');
      await this.release();
    });
  }

  close(): void {
    this.token = '';
    this.queue = this.queue.then(() => this.release());
  }

  private command(token: string, action: string): void {
    if (this.token === token) {
      this.emit(JSON.stringify({ type: 'reading-command', token, action }));
    }
  }

  private async sync(token: string, start: boolean): Promise<void> {
    if (this.token !== token || !canIUse('SystemCapability.Multimedia.AVSession.Core')) {
      return;
    }
    if (start) {
      await this.release();
      if (this.token !== token) {
        return;
      }
      const info = this.context.abilityInfo;
      const agent = await wantAgent.getWantAgent({
        wants: [{ bundleName: info.bundleName, moduleName: info.moduleName, abilityName: info.name }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 0,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      });
      if (this.token !== token) {
        return;
      }
      this.agent = agent;
      const session = await avSession.createAVSession(this.context, 'Deepseek GO', 'audio');
      this.session = session;
      session.on('play', () => this.command(token, 'play'));
      session.on('pause', () => this.command(token, 'pause'));
      session.on('stop', () => this.command(token, 'stop'));
      await session.setLaunchAbility(agent);
      await session.setAVMetadata({
        assetId: 'reading-' + token,
        title: this.context.resourceManager.getStringSync($r('app.string.reading_title').id),
        artist: 'Deepseek GO'
      });
      if (this.token !== token) {
        return;
      }
      await session.activate();
    }
    const session = this.session;
    const agent = this.agent;
    if (!session || !agent || this.token !== token) {
      return;
    }
    await session.setAVPlaybackState({
      state: this.paused ? avSession.PlaybackState.PLAYBACK_STATE_PAUSE : avSession.PlaybackState.PLAYBACK_STATE_PLAY
    });
    if (this.token !== token || this.paused) {
      await this.stopTask();
    } else if (!this.running && canIUse('SystemCapability.ResourceSchedule.BackgroundTaskManager.ContinuousTask')) {
      try {
        await backgroundTaskManager.startBackgroundRunning(this.context,
          backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK, agent);
        this.running = true;
      } catch {
        // 长时任务配额不足时保留前台朗读和播控按钮。
        hilog.warn(0x0000, 'PocketChat', 'Background reading unavailable');
      }
    }
  }

  private async stopTask(): Promise<void> {
    if (this.running) {
      this.running = false;
      try {
        await backgroundTaskManager.stopBackgroundRunning(this.context);
      } catch {
        // 系统可能已因音频焦点丢失而取消长时任务。
      }
    }
  }

  private async release(): Promise<void> {
    await this.stopTask();
    this.agent = null;
    const session = this.session;
    this.session = null;
    if (session) {
      try {
        await session.deactivate();
      } catch {}
      try {
        await session.destroy();
      } catch {}
    }
  }
}
