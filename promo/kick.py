import librosa, numpy as np, sys
f=sys.argv[1]; off=float(sys.argv[2])
y, sr = librosa.load(f, sr=22050, offset=off, duration=30)
S = np.abs(librosa.stft(y, n_fft=1024, hop_length=128))
freqs = librosa.fft_frequencies(sr=sr, n_fft=1024)
low = S[freqs<150].sum(0); 
flux = np.maximum(0, np.diff(low)); 
pk = librosa.util.peak_pick(flux, pre_max=20, post_max=20, pre_avg=40, post_avg=40, delta=flux.std()*0.8, wait=40)
t = pk*128/sr + off
d = np.diff(t)
print('kicks', np.round(t[:20],3)); print('median interval', np.median(d), '-> bpm', 60/np.median(d))
oenv = librosa.onset.onset_strength(y=y, sr=sr)
ac = librosa.autocorrelate(oenv, max_size=400)
lags = np.arange(len(ac))*512/sr
for bpm in (103.36, 152, 155, 161.5, 206.7):
    L = 60/bpm; i = int(round(L*sr/512)); print(bpm, ac[i-1:i+2].max()/ac[0])
