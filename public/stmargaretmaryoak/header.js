(function(){
  var top=document.querySelector('.top'); if(!top) return;
  var on=false;
  function update(){
    var y=window.pageYOffset||document.documentElement.scrollTop;
    if(!on && y>90){on=true;top.classList.add('shrunk');}
    else if(on && y<30){on=false;top.classList.remove('shrunk');}
  }
  window.addEventListener('scroll',update,{passive:true});
  update();
})();
