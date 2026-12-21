// 浏览器各自使用支持的录音编码，录完在本机解码并重采样为 DeepSeek 接受的 WAV。
export const MAX_SECONDS = 120;
const rate = 16000;

export async function toWav(recording: Blob) {
	const decoder = new OfflineAudioContext(1, 1, rate);
	const decoded = await decoder.decodeAudioData(await recording.arrayBuffer());
	const samples = decoded.getChannelData(0).subarray(0, rate * MAX_SECONDS);
	if (samples.length < rate / 4) throw new Error('录音太短，请再说一次');

	const buffer = new ArrayBuffer(44 + samples.length * 2);
	const view = new DataView(buffer);
	const write = (offset: number, text: string) => {
		for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
	};
	write(0, 'RIFF');
	view.setUint32(4, buffer.byteLength - 8, true);
	write(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	write(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	let peak = 0;
	for (let i = 0; i < samples.length; i++) {
		const value = Math.max(-1, Math.min(1, samples[i]));
		peak = Math.max(peak, Math.abs(value));
		view.setInt16(44 + i * 2, Math.round(value * 32767), true);
	}
	if (peak < 0.0001) throw new Error('没有录到声音，请检查麦克风');
	return new Blob([buffer], { type: 'audio/wav' });
}

export function record(stream: MediaStream, interrupted: () => void) {
	const recorder = new MediaRecorder(stream);
	const audio = new AudioContext();
	const meter = audio.createAnalyser();
	meter.fftSize = 1024;
	const samples = new Float32Array(meter.fftSize);
	const chunks: Blob[] = [];
	let stopped = false;

	function release() {
		stopped = true;
		stream.getTracks().forEach(track => track.stop());
		void audio.close();
	}

	try {
		audio.createMediaStreamSource(stream).connect(meter);
		recorder.ondataavailable = event => chunks.push(event.data);
		recorder.onstop = () => { if (!stopped) interrupted(); };
		recorder.onerror = interrupted;
		stream.getAudioTracks()[0].onended = interrupted;
		recorder.start();
	} catch (error) {
		release();
		throw error;
	}

	return {
		level() {
			meter.getFloatTimeDomainData(samples);
			let power = 0;
			for (const sample of samples) power += sample * sample;
			return Math.min(1, Math.sqrt(power / samples.length) * 12);
		},
		cancel() {
			recorder.onerror = null;
			if (recorder.state !== 'inactive') recorder.stop();
			release();
		},
		finish() {
			return new Promise<Blob>((resolve, reject) => {
				recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
				recorder.onerror = () => reject(new Error('录音中断，请再试一次'));
				try {
					recorder.stop();
				} finally {
					release();
				}
			});
		}
	};
}
