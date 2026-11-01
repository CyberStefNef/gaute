export function reviewImageSize({ width, height, availableWidth, viewportHeight, top, zoomed }) {
  if (
    ![width, height, availableWidth, viewportHeight].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    !Number.isFinite(top)
  )
    return null;
  const availableHeight = Math.max(1, viewportHeight - Math.max(0, top) - 24);
  const scale = Math.min(1, availableWidth / width, zoomed ? Infinity : availableHeight / height);
  return { width: width * scale, height: height * scale };
}

export function reviewImageScript() {
  return String.raw`
const reviewImageSize=${reviewImageSize.toString()};
let imageZoomed=false,imageFrame;
function fitReviewImage(){
  if(!selected)return;
  const frame=$('detail-image-frame'),image=$('review-image');
  if(!frame||!image)return;
  const size=reviewImageSize({width:selected.width,height:selected.height,availableWidth:frame.clientWidth,viewportHeight:window.innerHeight,top:frame.getBoundingClientRect().top+window.scrollY,zoomed:imageZoomed});
  if(size){image.style.width=size.width+'px';image.style.height=size.height+'px';}
  const zoom=$('zoom-image');zoom.textContent=imageZoomed?'Fit screen':'Zoom in';
  zoom.setAttribute('aria-label',imageZoomed?'Fit screenshot to screen':'Zoom screenshot');
}
function scheduleImageFit(){cancelAnimationFrame(imageFrame);imageFrame=requestAnimationFrame(fitReviewImage);}
window.addEventListener('resize',scheduleImageFit);
if(typeof ResizeObserver!=='undefined'){
  const imageObserver=new ResizeObserver(scheduleImageFit);
  imageObserver.observe($('detail'));
  imageObserver.observe($('sync-panel'));
}
`;
}
