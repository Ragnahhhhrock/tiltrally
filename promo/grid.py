import librosa, numpy as np, sys
f=sys.argv[1]; a=float(sys.argv[2]); b=float(sys.argv[3])
y, sr = librosa.load(f, sr=22050, offset=a, duration=b-a)
S = np.abs(librosa.stft(y, n_fft=1024, hop_length=128)); freqs = librosa.fft_frequencies(sr=sr, n_fft=1024)
low = S[freqs<150].sum(0); flux = np.maximum(0, np.diff(low))
pk = librosa.util.peak_pick(flux, pre_max=20, post_max=20, pre_avg=40, post_avg=40, delta=flux.std()*0.8, wait=40)
t = pk*128/sr + a
P=60/156.6; n=np.round((t-t[0])/P); A=np.vstack([n,np.ones_like(n)]).T
(per,t0),*_=np.linalg.lstsq(A,t,rcond=None); print('period',per,'bpm',60/per,'t0',t0, 'resid', np.abs(A@[per,t0]-t).max())
rms = librosa.feature.rms(y=y, hop_length=512)[0]; tt=librosa.frames_to_time(np.arange(len(rms)),sr=sr)+a
hi = S[freqs>4000].sum(0); th = np.arange(len(hi))*128/sr+a
for s in np.arange(a,b,per*4):
    m=(tt>=s)&(tt<s+per*4); mh=(th>=s)&(th<s+per*4)
    print(f'{s:7.2f} rms {rms[m].mean():.3f} hi {hi[mh].mean():.1f}')
