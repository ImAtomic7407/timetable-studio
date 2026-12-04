#!/bin/sh
# Downloads the open-licence models into ./models (git-ignored).
#   YuNet    (MIT)         finds the face and 5 landmarks
#   SFace    (Apache-2.0)  light recogniser, 37 MB
#   AuraFace (Apache-2.0)  heavier, more accurate recogniser, 261 MB
#   Face mesh (Apache-2.0, Google MediaPipe) 478 points, drawn on screen only, 3.7 MB
cd "$(dirname "$0")" || exit 1
mkdir -p models
cd models || exit 1
get() {
  if [ -s "$2" ]; then echo "have $2"; else curl -fL --retry 3 -o "$2" "$1"; fi
}
get https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx yunet.onnx
get https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx sface.onnx
get https://huggingface.co/fal/AuraFace-v1/resolve/main/glintr100.onnx auraface.onnx
get https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task face_landmarker.task
ls -l
