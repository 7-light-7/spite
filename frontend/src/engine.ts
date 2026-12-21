// The ship's engine, as sound. Nothing is downloaded: it is all made here from a few
// oscillators and some noise, and follows how hard the engine works and how fast the ship goes.
import { ULTRA_SPEED } from './flight'

export interface EngineState {
  on: boolean // in flight, and not muted
  thrust: number // 0 idle .. 1 full .. 2 boost .. 3 mega boost .. 4 ultra mega boost
  speed: number // parsecs a second
  charge: number // 0..1 while the ultra mega boost gathers power
}

const VOLUME = 0.4
const QUIET_AFTER = 1.5 // seconds of silence before the audio machinery is put to sleep

export function createEngineSound() {
  let context: AudioContext | null = null
  let tune: ((state: EngineState) => void) | null = null
  let silentSince = 0

  const build = (audio: AudioContext) => {
    const master = audio.createGain()
    master.gain.value = 0
    const limiter = audio.createDynamicsCompressor()
    master.connect(limiter).connect(audio.destination)

    const noiseBuffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate)
    const samples = noiseBuffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    const noise = audio.createBufferSource()
    noise.buffer = noiseBuffer
    noise.loop = true

    const oscillator = (type: OscillatorType) => {
      const made = audio.createOscillator()
      made.type = type
      made.start()
      return made
    }
    const gain = (value: number) => {
      const made = audio.createGain()
      made.gain.value = value
      return made
    }
    const filter = (type: BiquadFilterType, frequency: number, q: number) => {
      const made = audio.createBiquadFilter()
      made.type = type
      made.frequency.value = frequency
      made.Q.value = q
      return made
    }

    // The body of the sound is the engine's rumble, made the way the ultra mega boost's swell is:
    // clean deep tones, no buzz. A fundamental with its octave and the fifth above that, and a
    // second fundamental a hair sharp, so the pair beat slowly against each other. A throb on
    // the level keeps it alive, and a gentle squeeze at the end fills it out.
    const bodyMix = gain(1)
    const voices: { voice: OscillatorNode; ratio: number }[] = []
    for (const [ratio, level] of [[1, 1], [1.012, 0.7], [2, 0.45], [3, 0.2], [0.5, 0.5]]) {
      const voice = oscillator('sine')
      voice.connect(gain(level)).connect(bodyMix)
      voices.push({ voice, ratio })
    }
    const squeeze = audio.createWaveShaper()
    const curve = new Float32Array(257)
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i - 128) / 128) * 1.6)
    squeeze.curve = curve
    const body = gain(0)
    bodyMix.connect(squeeze).connect(body).connect(master)
    const throb = oscillator('sine')
    throb.frequency.value = 5
    const throbDepth = gain(0)
    throb.connect(throbDepth).connect(body.gain)

    // Under it, the exhaust: noise with the top taken off, so it is a low wash and not a hiss
    const roarFilter = filter('lowpass', 220, 0.5)
    const roar = gain(0)
    noise.connect(roarFilter).connect(roar).connect(master)
    const hissFilter = filter('highpass', 2200, 0.5)
    const hiss = gain(0)
    noise.connect(hissFilter).connect(hiss).connect(master)
    noise.start()

    // The beam: the laser in it. Two bright saws a hair apart, squeezed through a narrow ringing
    // filter that drifts up and down, with a fast shimmer on their pitch. It follows the throttle, and lingers on speed alone while the ship coasts.
    const beamA = oscillator('sawtooth')
    const beamB = oscillator('sawtooth')
    beamB.detune.value = -14
    const shimmer = oscillator('sine')
    shimmer.frequency.value = 23
    const shimmerDepth = gain(5)
    shimmer.connect(shimmerDepth)
    shimmerDepth.connect(beamA.frequency)
    shimmerDepth.connect(beamB.frequency)
    const beamFilter = filter('bandpass', 600, 9)
    const drift = oscillator('sine')
    drift.frequency.value = 0.6
    const driftDepth = gain(120)
    drift.connect(driftDepth).connect(beamFilter.frequency)
    const beam = gain(0)
    beamA.connect(beamFilter)
    beamB.connect(beamFilter)
    beamFilter.connect(beam).connect(master)

    // The zap: each time the engine is asked for more, a note that falls fast from high to low
    const zapVoice = oscillator('sawtooth')
    const zapFilter = filter('bandpass', 900, 3)
    const zap = gain(0)
    zapVoice.connect(zapFilter).connect(zap).connect(master)
    let lastThrust = 0

    // The swell: power gathering for the ultra mega boost. A clean, deep tone and its octave,
    // rising in pitch and in level as the charge builds. When the boost lets go the same voices
    // drop away in a long thump, under the explosion.
    const swellLow = oscillator('sine')
    const swellHigh = oscillator('sine')
    const swellHighLevel = gain(0.35)
    const swell = gain(0)
    swellLow.connect(swell)
    swellHigh.connect(swellHighLevel).connect(swell)
    swell.connect(master)
    // With the swell, a rush of noise that climbs as the charge builds
    const rushFilter = filter('bandpass', 250, 4)
    const rush = gain(0)
    noise.connect(rushFilter).connect(rush).connect(master)
    // The release: an explosion. A burst of noise that starts wide open and closes down to a
    // low roll as it dies, over the thump of the swell's voices dropping away.
    const blastFilter = filter('lowpass', 150, 0.7)
    const blast = gain(0)
    noise.connect(blastFilter).connect(blast).connect(master)
    // A big dark room for it to ring in: four seconds of fading noise with the top rolled off,
    // which is all an echo is
    const room = audio.createConvolver()
    const ring = audio.createBuffer(2, audio.sampleRate * 4, audio.sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const data = ring.getChannelData(channel)
      let held = 0
      for (let i = 0; i < data.length; i++) {
        const along = i / data.length
        held += (Math.random() * 2 - 1 - held) * (0.25 - 0.2 * along) // darker the longer it rings
        data[i] = held * Math.pow(1 - along, 2.5)
      }
    }
    room.buffer = ring
    const roomLevel = gain(0.9)
    blast.connect(room)
    swell.connect(room)
    room.connect(roomLevel).connect(master)
    // Under the ultra mega boost the beam gains a voice an octave down, for weight
    const beamDeep = oscillator('sawtooth')
    const beamDeepLevel = gain(0)
    shimmerDepth.connect(beamDeep.frequency)
    beamDeep.connect(beamDeepLevel).connect(beamFilter)
    let thumping = 0 // the audio clock's time until which the thump owns the swell's voices

    return (state: EngineState) => {
      const now = audio.currentTime
      const set = (param: AudioParam, value: number, seconds = 0.15) => param.setTargetAtTime(value, now, seconds)
      const thrust = Math.min(4, Math.max(0, state.thrust))
      const working = Math.min(1, thrust) // the throttle's share
      const boosting = Math.max(0, thrust - 1) // 0..3
      const pace = Math.min(1, Math.sqrt(state.speed / ULTRA_SPEED))

      const ultra = Math.max(0, thrust - 3) // 0..1, the ultra mega boost alone
      const deep = 44 + 14 * working + 6 * boosting // 44 Hz idling, 58 at full, 64 on boost, 70 on mega, 76 on ultra
      for (const { voice, ratio } of voices) set(voice.frequency, deep * ratio, 0.2)
      set(bodyMix.gain, 0.45 + 0.25 * working + 0.12 * boosting) // pushed harder into the squeeze as it works
      const bodyLevel = 0.22 + 0.3 * working + 0.08 * boosting
      set(body.gain, bodyLevel)
      set(throb.frequency, 5 + 2 * working + 1.5 * boosting)
      set(throbDepth.gain, bodyLevel * 0.18)
      set(roarFilter.frequency, 220 + 90 * thrust)
      set(roar.gain, 0.03 + 0.04 * thrust + 0.1 * ultra)
      set(hiss.gain, 0.004 * boosting)
      const note = 150 + 110 * working + 70 * boosting // 150 Hz idling, 260 at full, 330 on boost, 400 on mega, 470 on ultra
      set(beamA.frequency, note, 0.25)
      set(beamB.frequency, note, 0.25)
      set(beamDeep.frequency, note / 2, 0.25)
      set(beamDeepLevel.gain, 0.9 * ultra, 0.2)
      set(beamFilter.frequency, note * 3, 0.25)
      set(shimmer.frequency, 23 + 9 * boosting)
      set(beam.gain, 0.015 * Math.max(pace, working) + 0.035 * working + 0.02 * boosting + 0.04 * ultra, 0.2)

      // No zap when the ultra mega boost or a slingshot lets go: that moment is the explosion's
      if (state.on && thrust > lastThrust + 0.2 && thrust < 4) {
        const from = 1100 + 500 * thrust
        for (const param of [zapVoice.frequency, zapFilter.frequency, zap.gain]) param.cancelScheduledValues(now)
        zapVoice.frequency.setValueAtTime(from, now)
        zapVoice.frequency.exponentialRampToValueAtTime(140, now + 0.45)
        zapFilter.frequency.setValueAtTime(from, now)
        zapFilter.frequency.exponentialRampToValueAtTime(200, now + 0.45)
        zap.gain.setValueAtTime(0.05 + 0.03 * thrust, now)
        zap.gain.exponentialRampToValueAtTime(0.0001, now + 0.55)
      }
      if (state.on && thrust >= 4 && lastThrust < 4) {
        // Let go: a thump that falls away under the zap
        thumping = now + 2.6
        for (const param of [swellLow.frequency, swellHigh.frequency, swell.gain, rushFilter.frequency, rush.gain]) param.cancelScheduledValues(now)
        swellLow.frequency.setValueAtTime(72, now)
        swellLow.frequency.exponentialRampToValueAtTime(24, now + 2)
        swellHigh.frequency.setValueAtTime(144, now)
        swellHigh.frequency.exponentialRampToValueAtTime(48, now + 2)
        swell.gain.setValueAtTime(1.2, now)
        swell.gain.exponentialRampToValueAtTime(0.0001, now + 2.6)
        rush.gain.setTargetAtTime(0, now, 0.03) // the climb is cut off dead
        for (const param of [blastFilter.frequency, blast.gain]) param.cancelScheduledValues(now)
        // Low from the start, so it booms and does not crack, and it swells in over a moment
        blastFilter.frequency.setValueAtTime(420, now)
        blastFilter.frequency.exponentialRampToValueAtTime(55, now + 2.2)
        blast.gain.setValueAtTime(0.0001, now)
        blast.gain.exponentialRampToValueAtTime(1.6, now + 0.06)
        blast.gain.exponentialRampToValueAtTime(0.5, now + 0.8)
        blast.gain.exponentialRampToValueAtTime(0.0001, now + 3.2)
      } else if (now > thumping) {
        const charge = Math.min(1, Math.max(0, state.charge))
        const tone = 36 * Math.pow(2.4, charge) // 36 Hz rising to 86
        set(swellLow.frequency, tone, 0.05)
        set(swellHigh.frequency, tone * 2, 0.05)
        set(swell.gain, 0.75 * charge * charge, 0.08)
        set(rushFilter.frequency, 250 * Math.pow(12, charge), 0.05) // 250 Hz climbing to 3 kHz
        set(rush.gain, 0.3 * charge * charge, 0.08)
      }
      lastThrust = thrust
      set(master.gain, state.on ? VOLUME : 0, 0.25)
    }
  }

  return {
    // Browsers only let sound start from a click or a key: call this from one
    wake() {
      try {
        if (!context) {
          // An iPhone with its ringer switch off silences a web page's sound unless the page says
          // it is playing something, as a music or video app would. Newer iPhones let it say so.
          const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
          if (session) session.type = 'playback'
          context = new AudioContext()
          tune = build(context)
        }
        // Not only 'suspended': a phone call or a switch of apps leaves an iPhone's 'interrupted'
        if (context.state !== 'running') void context.resume().catch(() => {})
      } catch {
        // no sound on this browser; the ship flies without it
      }
    },
    update(dt: number, state: EngineState) {
      if (!context || !tune) return
      if (state.on) {
        silentSince = 0
        if (context.state !== 'running') void context.resume().catch(() => {})
      } else {
        silentSince += dt
        if (silentSince > QUIET_AFTER && context.state === 'running') void context.suspend().catch(() => {})
      }
      tune(state)
    },
    dispose() {
      void context?.close().catch(() => {})
      context = null
      tune = null
    },
  }
}
