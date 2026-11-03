//tracks score and loops through exercises and problems

let basic_header = "Score: ";
let score = 0;
let clicks = 0;


function handleClickChest(exercise, problem, chest) {

    if (clicks === 0) {
        showDetails(exercise, problem, chest);
        clicks += 1;
    }
    else if (clicks === 1) {
        checkCorrect(exercise, problem, chest);
        clicks = 0;
    }
    else {
        alert("what");
    }
}

function goNextProb(curr_ex, next_prob) {
    var curr_prob = document.getElementById(curr_ex); //eg: Ex1

    //change map image
    //reset all chests to chest.png
    //update problem info

}

//function goNextEx(curr_ex, next_ex) {} works same as above but goes to next Ex