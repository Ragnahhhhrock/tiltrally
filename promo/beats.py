import librosa, numpy as np, sys
for f in sys.argv[1:]:
    y, sr = librosa.load(f, sr=22050, mono=True)
    tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units='time')
    rms = librosa.feature.rms(y=y, hop_length=sr)[0]  # per second
    print(f, 'tempo', tempo, 'nbeats', len(beats))
    print('first beats', np.round(beats[:8],3))
    print('rms/sec', ' '.join(f'{v:.2f}' for v in rms[:120]))
